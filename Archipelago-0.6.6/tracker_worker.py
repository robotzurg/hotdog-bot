"""Persistent Universal Tracker worker.

Reads newline-delimited JSON requests on stdin and writes NDJSON responses,
keeping the interpreter (and UT's class-level multiworld cache) alive between
requests instead of paying a full cold start per lookup.

Request:   {"id": 1, "key": "conn-id", "slot": "AllRepo", "address": "archipelago.gg:38281",
            "password": null, "yaml_dir": "/abs/path/to/Players/conn-id"}
           `key` namespaces the caches so several multiworlds can share one worker;
           `yaml_dir` is the folder UT generates the launch multiworld from.
           Add "next_progression": true to also work out which items would unlock checks.
Response:  {"id": 1, "items": ["Region | Location", ...], "go_mode": "yes" | "glitched" | "no" | null}
           `go_mode` is whether the goal is in logic; null if the world's goal couldn't be evaluated.
           With "next_progression", also "next": [{"name": "Item", "checks": 3, "goal": false}, ...]
           {"id": 1, "error": "..."}
Invalidate: {"id": 2, "invalidate": "conn-id", "yaml_dir": "..."} -> {"id": 2, "items": []}
Emitted once when worlds are loaded and requests can be served:
           {"ready": true}

Run from the Archipelago root with the venv interpreter:
    ./venv/bin/python3 tracker_worker.py
"""

import asyncio
import collections
import json
import logging
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

# Archipelago and the worlds print a great deal to stdout during generation.
# Claim the real stdout for the protocol before importing any of it, then point
# fd 1 at stderr so stray prints can never corrupt a response line.
_protocol_out = os.fdopen(os.dup(1), "w", encoding="utf-8")
os.dup2(2, 1)
sys.stdout = sys.stderr

REQUEST_TIMEOUT = float(os.environ.get("TRACKER_REQUEST_TIMEOUT", "180"))
REUSE_LAUNCH_MW = os.environ.get("TRACKER_REUSE_LAUNCH_MW", "1") != "0"

# Utils computes `gui_enabled = not sys.stdout or "--nogui" not in sys.argv` at
# import time. Without this the worker loads Kivy and aborts trying to open a
# Window. Must happen before anything pulls in Utils.
if "--nogui" not in sys.argv:
    sys.argv.insert(1, "--nogui")

from BaseClasses import ItemClassification, LocationProgressType  # noqa: E402
from worlds.tracker.TrackerClient import TrackerGameContext, server_loop  # noqa: E402
from worlds.tracker.TrackerCore import TrackerCore, TrackerLogLineGroup  # noqa: E402


def quiet_logging():
    """Utils.init_logging() strips root handlers and resets the level to INFO,
    so this has to be re-asserted after anything that triggers it."""
    logging.getLogger().setLevel(logging.ERROR)
    for name in ("websockets", "kivy", "kivymd", "asyncio"):
        logging.getLogger(name).setLevel(logging.ERROR)


quiet_logging()

# yaml_dir -> launch multiworld, so each multiworld's YAML folder is generated once
_launch_mws = {}

# UT caches generated multiworlds on TrackerCore keyed by slot_data *alone* --
# no game, no slot name (see TrackerCore.run_generator). Two slots whose
# slot_data compares equal collide and get handed each other's multiworld,
# which surfaces as "Your datapackage is incorrect" once updateTracker reads
# item_id_to_name off the wrong game. Harmless when every lookup ran in its own
# process and the cache was always empty; not harmless in a worker. So give
# each slot its own cache: a hit can then only ever be that slot's own entry.
CACHE_SLOTS = int(os.environ.get("TRACKER_CACHE_SLOTS", "8"))
_slot_caches = collections.OrderedDict()  # (key, slot) -> (multiworlds, slot_datas)


def bind_slot_cache(cache_key):
    entry = _slot_caches.pop(cache_key, None) or ([], [])
    _slot_caches[cache_key] = entry  # reinsert at the end = most recently used
    while len(_slot_caches) > CACHE_SLOTS:
        evicted, _ = _slot_caches.popitem(last=False)
        print(f"[worker] evicted multiworld cache for {evicted}", file=sys.stderr)
    TrackerCore.cached_multiworlds, TrackerCore.cached_slot_data = entry


# Attributes run_generator() sets from host settings that updateTracker() later
# reads. TrackerCore.__init__ does NOT set these, so a reused launch multiworld
# has to bring them along or updateTracker dies on the second request.
_HOST_SETTING_ATTRS = ("output_format", "hide_excluded", "use_split", "enable_glitched_logic",
                       "sorting_priorities", "sorting_method")

# UT puts its own error and status lines into readable_locations; only these are actual locations
_LOCATION_GROUPS = {
    TrackerLogLineGroup.DEFAULT, TrackerLogLineGroup.HINTED, TrackerLogLineGroup.EXCLUDED,
    TrackerLogLineGroup.EXCLUDED_GLITCHED, TrackerLogLineGroup.HINTED_GLITCHED, TrackerLogLineGroup.GLITCHED,
}


def prime_core_from_cache(core, launch_mw):
    """Reproduce the host-settings half of TrackerCore.run_generator() without
    regenerating the launch multiworld.

    Mirrors the `self._set_host_settings()` unpacking at TrackerCore.run_generator.
    Returns False if that contract has shifted, so the caller can fall back to a
    real run_generator() rather than half-initializing the core.
    """
    try:
        (_yaml_path, core.output_format, core.hide_excluded, core.use_split,
         deferred, core.enable_glitched_logic, core.sorting_priorities,
         core.sorting_method) = core._set_host_settings()
    except Exception as err:
        print(f"[worker] host-settings reuse failed ({err}), regenerating", file=sys.stderr)
        return False

    if core.enforce_deferred_connections is None:
        core.enforce_deferred_connections = deferred
    core.launch_multiworld = launch_mw

    missing = [a for a in _HOST_SETTING_ATTRS if not hasattr(core, a)]
    if missing:
        print(f"[worker] core missing {missing} after reuse, regenerating", file=sys.stderr)
        return False
    return True


# Some apworlds' custom_ut_sort look the location label up in their location table, but UT appends
# the hint text to hinted locations' labels first (e.g. SMO: KeyError on "Name (**Item** for Slot)").
# When the apworld's sort throws, sort by region instead of failing the whole request.
_original_sort_log_lines = TrackerCore.sort_log_lines


def _tolerant_sort_log_lines(self):
    try:
        _original_sort_log_lines(self)
    except Exception as err:
        if self.sorting_method != "apworld":
            raise
        print(f"[worker] apworld sort failed ({type(err).__name__}: {err}), sorting by region", file=sys.stderr)
        self.sorting_method = "region"
        try:
            _original_sort_log_lines(self)
        finally:
            self.sorting_method = "apworld"


TrackerCore.sort_log_lines = _tolerant_sort_log_lines


def get_go_mode(multiworld, player_id, struct):
    """Same check as the "Go mode" label in UT's GUI."""
    try:
        if multiworld.has_beaten_game(struct.state, player_id):
            return "yes"
        if struct.glitches_state and multiworld.has_beaten_game(struct.glitches_state, player_id):
            return "glitched"
        return "no"
    except Exception as err:
        print(f"[worker] go mode check failed ({type(err).__name__}: {err})", file=sys.stderr)
        return None


def find_next_progression(multiworld, player_id, base_state, missing_locations, hide_excluded):
    """Structured version of tracker_addons' /next_progression, which can only log its results.

    Tries one more of each progression item on a copy of the current state, and reports the ones
    that put new checks (or the goal) in logic.
    """
    event_locations = [loc for loc in multiworld.get_locations(player_id) if not loc.address]

    def count_checks(state):
        return sum(1 for loc in multiworld.get_reachable_locations(state, player_id)
                   if isinstance(loc.address, int) and loc.address in missing_locations
                   and not (hide_excluded and loc.progress_type == LocationProgressType.EXCLUDED))

    base_checks = count_checks(base_state)
    already_go_mode = multiworld.has_beaten_game(base_state, player_id)
    # Skip events, which can never be received: they have no code, or (e.g. ALttP's Triforce) sit on
    # a location with no address
    names = sorted({item.name for item in multiworld.get_items()
                    if item.player == player_id and item.advancement and item.code is not None
                    and (item.location is None or item.location.address)})

    results = []
    for name in names:
        try:
            item = multiworld.create_item(name, player_id)
            item.classification |= ItemClassification.progression
            state = base_state.copy()
            state.collect(item, True)
            state.sweep_for_advancements(locations=event_locations)
            checks = count_checks(state) - base_checks
            goal = not already_go_mode and multiworld.has_beaten_game(state, player_id)
        except Exception as err:
            print(f"[worker] couldn't try item {name} ({type(err).__name__}: {err})", file=sys.stderr)
            continue
        if checks > 0 or goal:
            results.append({"name": name, "checks": checks, "goal": bool(goal)})

    results.sort(key=lambda r: (not r["goal"], -r["checks"], r["name"]))
    return results


def send(payload):
    _protocol_out.write(json.dumps(payload) + "\n")
    _protocol_out.flush()


class WorkerContext(TrackerGameContext):
    """Captures the tracker state instead of logging it line by line."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.captured = None
        self.resolved_empty = False
        self.go_mode = None
        self.resolved = None  # arguments for find_next_progression

    # The worker logs in as real player slots, and must never send a DeathLink (or any Bounce) as
    # one. Drop Bounces at the send, beneath anything UT or a world's client code could call.
    async def send_msgs(self, msgs):
        allowed = [msg for msg in msgs if not (isinstance(msg, dict) and msg.get("cmd") == "Bounce")]
        if len(allowed) < len(msgs):
            print("[worker] blocked an outgoing Bounce (DeathLink) packet", file=sys.stderr)
        if allowed:
            await super().send_msgs(allowed)

    async def send_death(self, death_text=""):
        pass

    async def update_death_link(self, death_link):
        # Never take the DeathLink tag either, so the worker isn't even sent deaths
        await super().update_death_link(False)

    def readable_locations(self):
        core = self.tracker_core
        return [core.log_line_to_readable_string(line)
                for group in sorted(core.log_lines)
                for line in core.log_lines[group]
                if line.group in _LOCATION_GROUPS]

    def updateTracker(self):
        state = super().updateTracker()
        # updateTracker fires on every watcher tick, including before the
        # multiworld is ready; only keep a state that actually resolved.
        readable = self.readable_locations() if state is not None and state.state is not None else []
        if readable:
            self.captured = readable
        elif state is not None and state.state is not None:
            # A real collection state with nothing readable: the slot has no
            # checks in logic right now. The placeholder UT returns before the
            # multiworld is ready has no collection state, so it can't land here.
            self.resolved_empty = True

        core = self.tracker_core
        if state is not None and state.state is not None and core.multiworld is not None:
            self.go_mode = get_go_mode(core.multiworld, core.player_id, state)
            self.resolved = (core.multiworld, core.player_id, state.state,
                             set(core.missing_locations), core.hide_excluded)
        return state


async def run_request(key, slot, address, password, yaml_dir, next_progression=False):
    bind_slot_cache((key, slot))

    ctx = WorkerContext(address, password, print_list=True)
    ctx.auth = slot
    # run_generator() and UT's regen-on-connect both fall back to this folder;
    # passing it as override_yaml_path instead would switch UT into single-slot regen mode.
    ctx.tracker_core.player_folder_override = yaml_dir
    ctx.server_task = asyncio.create_task(server_loop(ctx), name="server loop")
    quiet_logging()

    primed = False
    launch_mw = _launch_mws.get(yaml_dir)
    if REUSE_LAUNCH_MW and launch_mw is not None:
        primed = prime_core_from_cache(ctx.tracker_core, launch_mw)
    if not primed:
        ctx.run_generator()
        if ctx.tracker_core.gen_error:
            raise RuntimeError(f"generation failed for {yaml_dir}: {ctx.tracker_core.gen_error.strip().splitlines()[-1]}")
        if REUSE_LAUNCH_MW:
            _launch_mws[yaml_dir] = ctx.tracker_core.launch_multiworld
    ctx.use_split = ctx.tracker_core.use_split

    try:
        await asyncio.wait_for(ctx.exit_event.wait(), timeout=REQUEST_TIMEOUT)
    except asyncio.TimeoutError:
        pass
    finally:
        try:
            await ctx.shutdown()
        except Exception:
            pass
        # UT leaves GameWatcher and the server loop running. Cancel and drain
        # them, or asyncio.run() closes the loop with tasks still pending and
        # logs "Task exception was never retrieved".
        leftover = [t for t in asyncio.all_tasks() if t is not asyncio.current_task()]
        for task in leftover:
            task.cancel()
        if leftover:
            await asyncio.gather(*leftover, return_exceptions=True)

    if ctx.captured is None and not ctx.resolved_empty:
        raise RuntimeError(f"tracker produced no state for {slot}")

    result = {"items": ctx.captured or [], "go_mode": ctx.go_mode}
    if next_progression:
        if ctx.resolved is None:
            raise RuntimeError(f"tracker produced no state for {slot}")
        result["next"] = find_next_progression(*ctx.resolved)
    return result


def main():
    send({"ready": True})

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except ValueError as err:
            send({"id": None, "error": f"bad request: {err}"})
            continue

        req_id = req.get("id")

        # Sent when a connection's YAMLs change: drop everything generated from them
        if "invalidate" in req:
            key, yaml_dir = req["invalidate"], req.get("yaml_dir")
            _launch_mws.pop(yaml_dir, None)
            for cache_key in [k for k in _slot_caches if k[0] == key]:
                del _slot_caches[cache_key]
            send({"id": req_id, "items": []})
            continue

        try:
            result = asyncio.run(run_request(
                req.get("key", ""), req["slot"], req["address"], req.get("password"), req["yaml_dir"],
                bool(req.get("next_progression"))))
            send({"id": req_id, **result})
        except Exception as err:  # one bad slot must not kill the worker
            send({"id": req_id, "error": f"{type(err).__name__}: {err}"})


if __name__ == "__main__":
    main()
