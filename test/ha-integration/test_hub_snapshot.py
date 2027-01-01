"""Exercise the real cached-state frame handler without HA or network calls."""
import asyncio
import ast
import importlib
from pathlib import Path
import sys
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

ROOT = Path(__file__).resolve().parents[2] / "custom_components" / "zigbee2matter"


class SnapshotTests(unittest.TestCase):
    def setUp(self):
        self.signals = []
        modules = {}
        # Stub only external HA/aiohttp import boundaries, not hub/const.
        for name in (
            "aiohttp", "homeassistant", "homeassistant.core", "homeassistant.exceptions",
            "homeassistant.const", "homeassistant.helpers", "homeassistant.helpers.aiohttp_client",
            "homeassistant.helpers.dispatcher", "z2m_offline",
        ):
            modules[name] = ModuleType(name)
        modules["homeassistant.core"].HomeAssistant = object
        modules["homeassistant.exceptions"].HomeAssistantError = RuntimeError
        modules["homeassistant.const"].Platform = SimpleNamespace(**{
            key: key for key in ("LIGHT", "SWITCH", "SENSOR", "BINARY_SENSOR", "COVER",
                                 "CLIMATE", "LOCK", "BUTTON", "NUMBER", "SELECT", "EVENT")
        })
        modules["homeassistant.helpers.aiohttp_client"].async_get_clientsession = self.no_network
        modules["homeassistant.helpers.dispatcher"].async_dispatcher_send = self.dispatch
        modules["z2m_offline"].__path__ = [str(ROOT)]
        self.patcher = patch.dict(sys.modules, modules)
        self.patcher.start()
        self.addCleanup(self.patcher.stop)
        hub_type = importlib.import_module("z2m_offline.hub").Zigbee2MatterHub
        self.hub = hub_type(object(), "test-entry", "unused.invalid", 8090, "synthetic", False, True, "direct")
        self.hub.states = {"old": {"value": {"level": 1}, "available": True}}
        self.hub._epoch = "old-epoch"
        self.hub._seq = 4
        self.hub.connected = True

    def no_network(self, *args):
        self.fail("cached snapshot processing must not access network")

    def dispatch(self, hass, signal, *args):
        self.signals.append((signal, set(self.hub.states)))

    def snapshot(self, payload, epoch="new-epoch", sequence=10):
        return {"type": "snapshot", "epoch": epoch, "sequence": sequence, "payload": payload}

    def assert_preserved(self):
        self.assertEqual(self.hub.states, {"old": {"value": {"level": 1}, "available": True}})
        self.assertEqual((self.hub._epoch, self.hub._seq), ("old-epoch", 4))
        self.assertEqual(self.signals, [])

    def test_malformed_snapshot_preserves_cache_and_requests_resync(self):
        for payload in ({}, {"records": "invalid"}, {"records": [{"key": "new"}, None]},
                        {"records": [{"key": "dup"}, {"key": "dup"}]},
                        {"records": [{"key": "bad", "availability": "yes"}]}):
            with self.subTest(payload=payload):
                self.assertFalse(self.hub._handle_frame(self.snapshot(payload)))
                self.assert_preserved()

    def test_invalid_snapshot_identity_does_not_advance(self):
        for epoch, sequence in (("", 10), (None, 10), ("valid", -1), ("valid", True), ("valid", "10"), ("valid", 2**53)):
            with self.subTest(epoch=epoch, sequence=sequence):
                self.assertFalse(self.hub._handle_frame(self.snapshot({"records": []}, epoch, sequence)))
                self.assert_preserved()

    def test_valid_snapshot_notifies_after_complete_replacement(self):
        records = [{"key": "a", "observedValue": {"temperature": 22}, "availability": True},
                   {"key": "b", "observedValue": {"humidity": 40}}]
        self.assertTrue(self.hub._handle_frame(self.snapshot({"records": records})))
        self.assertEqual(set(self.hub.states), {"a", "b"})
        self.assertEqual(self.hub.state_value("a"), {"temperature": 22})
        self.assertEqual((self.hub._epoch, self.hub._seq), ("new-epoch", 10))
        self.assertEqual(len(self.signals), 3)
        self.assertTrue(all(keys == {"a", "b"} for _, keys in self.signals))

    def test_explicit_empty_snapshot_is_valid(self):
        self.assertTrue(self.hub._handle_frame(self.snapshot({"records": []})))
        self.assertEqual(self.hub.states, {})
        self.assertEqual(len(self.signals), 1)

    def test_malformed_snapshot_event_preserves_cache_and_sequence(self):
        frame = {"type": "event", "event": {"epoch": "old-epoch", "sequence": 5,
                 "type": "snapshot", "payload": {"records": [{"key": "new"}, {"key": 42}]}}}
        self.assertFalse(self.hub._handle_frame(frame))
        self.assert_preserved()

    def test_valid_snapshot_event_and_following_delta(self):
        frame = {"type": "event", "event": {"epoch": "old-epoch", "sequence": 5,
                 "type": "snapshot", "payload": {"records": [{"key": "new", "availability": False}]}}}
        self.assertTrue(self.hub._handle_frame(frame))
        self.assertEqual(self.hub._seq, 5)
        self.assertFalse(self.hub.state_available("new"))
        delta = {"type": "event", "event": {"epoch": "old-epoch", "sequence": 6,
                 "type": "delta", "key": "new",
                 "payload": {"key": "new", "observedValue": {"level": 2}, "availability": True}}}
        self.assertTrue(self.hub._handle_frame(delta))
        self.assertEqual(self.hub.state_value("new"), {"level": 2})
        self.assertTrue(self.hub.state_available("new"))
        delta["event"]["sequence"] = 8
        self.assertFalse(self.hub._handle_frame(delta))
        self.assertEqual(self.hub._seq, 6)

    def test_malformed_inventory_keeps_all_last_known_maps(self):
        prior_device = {"id": "0x0011223344556677", "entities": []}
        prior_entity = {"uniqueId": "previous", "stateKey": "dev:net:0011223344556677:1:state"}
        self.hub.devices = {"0011223344556677": prior_device}
        self.hub.entities = {"previous": prior_entity}
        self.hub.hidden = [{"uniqueId": "hidden"}]
        before = (self.hub.devices, self.hub.entities, self.hub.hidden)
        valid = {"id": "0x0011223344556699", "entities": []}
        for invalid in (None, {"id": ""}, {"id": "0011223344556699"},
                        {"id": "0x0011223344556688", "entities": "broken"},
                        {"id": "0x0011223344556688", "entities": [{"uniqueId": []}]},
                        {"id": "0x0011223344556688", "entities": [{"uniqueId": "bad"}]},
                        {"id": "0x0011223344556688", "entities": [None]}):
            with self.subTest(invalid=invalid):
                self.hub.devices, self.hub.entities, self.hub.hidden = before
                self.signals.clear()
                self.hub.async_fetch_devices = AsyncMock(return_value=[valid, invalid])
                error = importlib.import_module("z2m_offline.hub").CannotConnect
                with self.assertRaises(error):
                    asyncio.run(self.hub.async_refresh_inventory())
                for actual, old in zip((self.hub.devices, self.hub.entities, self.hub.hidden), before):
                    self.assertIs(actual, old)
                self.assertEqual(self.signals, [])

    def test_invalid_entity_display_metadata_does_not_publish_inventory(self):
        self.hub.mode = "hybrid"
        self.hub.devices = {"previous": {"id": "previous"}}
        self.hub.entities = {"previous": {"uniqueId": "previous"}}
        before = (self.hub.devices, self.hub.entities, self.hub.hidden)
        error = importlib.import_module("z2m_offline.hub").CannotConnect
        for bad in ({"matterCovered": "false"}, {"config": ["bad"]},
                    {"config": "bad"}, {"property": ["bad"]}):
            with self.subTest(metadata=bad):
                self.hub.devices, self.hub.entities, self.hub.hidden = before
                self.signals.clear()
                definition = {"uniqueId": "fixture", "stateKey": "dev:net:0011223344556677:1:state",
                              **bad}
                self.hub.async_fetch_devices = AsyncMock(return_value=[
                    {"id": "0011223344556677", "entities": [definition]},
                ])
                with self.assertRaises(error):
                    asyncio.run(self.hub.async_refresh_inventory())
                for actual, old in zip((self.hub.devices, self.hub.entities, self.hub.hidden), before):
                    self.assertIs(actual, old)
                self.assertEqual(self.signals, [])

    def test_inventory_rejects_invalid_or_foreign_state_identity(self):
        self.hub.devices = {"previous": {"id": "previous"}}
        self.hub.entities = {"previous": {"uniqueId": "previous"}}
        before = (self.hub.devices, self.hub.entities, self.hub.hidden)
        error = importlib.import_module("z2m_offline.hub").CannotConnect
        for state_key in ("dev:net:0011223344556688:1:state",
                          "not-a-state-key", "dev::0011223344556677:1:state",
                          "grp:net:0011223344556677:1:state",
                          "dev:net:0011223344556677:01:state",
                          "dev:net:0011223344556677:256:state",
                          "dev:net:0011223344556677:1:other"):
            with self.subTest(state_key=state_key):
                self.hub.devices, self.hub.entities, self.hub.hidden = before
                self.signals.clear()
                self.hub.async_fetch_devices = AsyncMock(return_value=[
                    {"id": "0011223344556677", "entities": [
                        {"uniqueId": "fixture", "stateKey": state_key}]},
                ])
                with self.assertRaises(error):
                    asyncio.run(self.hub.async_refresh_inventory())
                for actual, old in zip((self.hub.devices, self.hub.entities, self.hub.hidden), before):
                    self.assertIs(actual, old)
                self.assertEqual(self.signals, [])

    def test_canonical_state_keys_accept_endpoint_boundaries_and_normalized_device_id(self):
        definitions = [{"uniqueId": f"fixture-{ep}", "stateKey":
                        f"dev:00000000-0000-0000-0000-000000000001:001122334455aabb:{ep}:state"}
                       for ep in (0, 255)]
        self.hub.async_fetch_devices = AsyncMock(return_value=[
            {"id": "0x001122334455AABB", "entities": definitions},
        ])
        asyncio.run(self.hub.async_refresh_inventory())
        self.assertEqual(self.hub.entities, {item["uniqueId"]: item for item in definitions})
        self.assertEqual(set(self.hub.devices), {"001122334455aabb"})

    def test_inventory_rejects_invalid_registry_labels_and_enabled_default(self):
        self.hub.devices = {"previous": {"id": "previous"}}
        self.hub.entities = {"previous": {"uniqueId": "previous"}}
        before = (self.hub.devices, self.hub.entities, self.hub.hidden)
        error = importlib.import_module("z2m_offline.hub").CannotConnect
        for device_meta, entity_meta in (
            ({"name": ["bad"]}, {}), ({"vendor": 42}, {}), ({"model": {}}, {}),
            ({}, {"name": ["bad"]}), ({}, {"icon": True}),
            ({}, {"objectId": []}), ({}, {"platform": {}}),
            ({}, {"enabledByDefault": "false"}),
        ):
            with self.subTest(device_metadata=device_meta, entity_metadata=entity_meta):
                self.hub.devices, self.hub.entities, self.hub.hidden = before
                self.signals.clear()
                definition = {"uniqueId": "fixture", "stateKey": "dev:net:0011223344556677:1:state",
                              **entity_meta}
                self.hub.async_fetch_devices = AsyncMock(return_value=[
                    {"id": "0011223344556677", "entities": [definition], **device_meta},
                ])
                with self.assertRaises(error):
                    asyncio.run(self.hub.async_refresh_inventory())
                for actual, old in zip((self.hub.devices, self.hub.entities, self.hub.hidden), before):
                    self.assertIs(actual, old)
                self.assertEqual(self.signals, [])

    def test_inventory_preserves_valid_text_metadata_and_explicit_disabled_default(self):
        definition = {"uniqueId": "fixture", "stateKey": "dev:net:0011223344556677:1:state",
                      "name": "Fixture sensor", "icon": "mdi:gauge", "platform": "sensor",
                      "objectId": "temperature", "enabledByDefault": False}
        self.hub.async_fetch_devices = AsyncMock(return_value=[
            {"id": "0011223344556677", "name": "Fixture", "vendor": None,
             "model": "Synthetic model", "entities": [definition]},
        ])
        asyncio.run(self.hub.async_refresh_inventory())
        self.assertEqual(self.hub.entities["fixture"], definition)
        self.assertIs(self.hub.entities["fixture"]["enabledByDefault"], False)
        self.assertEqual(self.hub.devices["0011223344556677"]["name"], "Fixture")

    def test_inventory_duplicate_entity_does_not_overwrite(self):
        definition = {"uniqueId": "duplicate", "stateKey": "dev:net:0011223344556677:1:state"}
        self.hub.async_fetch_devices = AsyncMock(return_value=[
            {"id": "0011223344556677", "entities": [definition, definition]},
        ])
        error = importlib.import_module("z2m_offline.hub").CannotConnect
        with self.assertRaises(error):
            asyncio.run(self.hub.async_refresh_inventory())
        self.assertEqual(self.hub.devices, {})
        self.assertEqual(self.signals, [])

    def test_valid_inventory_hybrid_and_explicit_empty_replacement(self):
        self.hub.mode = "hybrid"
        entity = {"uniqueId": "visible", "stateKey": "dev:net:0011223344556677:1:state",
                  "matterCovered": False, "property": "temperature", "config": {"unit": "C"}}
        hidden = {"uniqueId": "hidden", "stateKey": entity["stateKey"], "matterCovered": True}
        device = {"id": "0x0011223344556677", "entities": [entity, hidden]}
        self.hub.async_fetch_devices = AsyncMock(return_value=[device])
        asyncio.run(self.hub.async_refresh_inventory())
        self.assertEqual(self.hub.devices, {"0011223344556677": device})
        self.assertEqual(self.hub.entities, {"visible": entity})
        self.assertEqual(self.hub.hidden, [hidden])
        self.hub.async_fetch_devices = AsyncMock(return_value=[])
        asyncio.run(self.hub.async_refresh_inventory())
        self.assertEqual((self.hub.devices, self.hub.entities, self.hub.hidden), ({}, {}, []))
        self.assertEqual(len(self.signals), 2)

    def test_malformed_delta_never_advances_or_changes_cache(self):
        for etype, key, payload in (
            ("delta", "old", None),
            ("delta", "old", {"key": "wrong", "observedValue": {"level": 9}}),
            ("delta", "old", {"key": "old", "availability": "false"}),
            ("availability", "old", {"key": "old", "availability": 0}),
            ("delta", "old", {"removed": "false"}),
            ("delta", "", {"removed": True}),
            ("delta", [], {"removed": True}),
            ("delta", "old", {"removed": True, "key": "wrong"}),
        ):
            with self.subTest(etype=etype, key=key, payload=payload):
                self.hub.states = {"old": {"value": {"level": 1}, "available": True}}
                self.hub._seq = 4
                self.signals.clear()
                frame = {"type": "event", "event": {"epoch": "old-epoch", "sequence": 5,
                         "type": etype, "key": key, "payload": payload}}
                self.assertFalse(self.hub._handle_frame(frame))
                self.assert_preserved()

    def test_valid_availability_unknown_and_removed_event_are_applied(self):
        frame = {"type": "event", "event": {"epoch": "old-epoch", "sequence": 5,
                  "type": "availability", "key": "old",
                  "payload": {"key": "old", "observedValue": {"level": 1}}}}
        self.assertTrue(self.hub._handle_frame(frame))
        self.assertEqual(self.hub._seq, 5)
        self.assertEqual(self.hub.states["old"], {"value": {"level": 1}, "available": None})
        frame["event"].update({"sequence": 6, "type": "delta", "payload": {"removed": True}})
        self.assertTrue(self.hub._handle_frame(frame))
        self.assertEqual(self.hub._seq, 6)
        self.assertEqual(self.hub.states, {})
        self.assertEqual(len(self.signals), 2)

    def test_inventory_burst_coalesces_but_event_during_read_triggers_followup(self):
        async def run():
            started = asyncio.Event()
            release = asyncio.Event()
            calls = 0

            async def refresh():
                nonlocal calls
                calls += 1
                if calls == 1:
                    started.set()
                    await release.wait()

            self.hub.hass = SimpleNamespace(async_create_background_task=lambda coro, name: asyncio.create_task(coro))
            self.hub.async_refresh_inventory = refresh
            # No bridge or real sleeps. All ordering uses synchronization events.
            with patch("z2m_offline.hub.asyncio.sleep", new=AsyncMock()):
                self.hub._schedule_refresh()
                self.hub._schedule_refresh()
                self.hub._schedule_refresh()
                await started.wait()
                self.assertEqual(calls, 1)
                self.hub._schedule_refresh()
                self.hub._schedule_refresh()
                release.set()
                await self.hub._refresh_task
                self.assertEqual(calls, 2)
        asyncio.run(run())

    def test_endpoint_authority_formats_ipv6_and_trims_host(self):
        for host, expected in (("2001:db8::10", "http://[2001:db8::10]:8090/api/v1"),
                               ("[2001:db8::10]", "http://[2001:db8::10]:8090/api/v1"),
                               (" bridge.example.invalid ", "http://bridge.example.invalid:8090/api/v1")):
            with self.subTest(host=host):
                self.hub.host = host
                self.assertEqual(self.hub._base, expected)

    def test_invalid_endpoint_is_rejected_before_session_access(self):
        error = importlib.import_module("z2m_offline.hub").CannotConnect
        for host, port in (("https://bridge.example.invalid", 8090), ("host@other.invalid", 8090),
                           ("host/path", 8090), ("host#fragment", 8090), ("host?query", 8090),
                           ("host:8090", 8090), ("host\nother", 8090), ("[invalid]", 8090),
                           ("host", 0), ("host", 65536), ("host", True)):
            with self.subTest(host=host, port=port):
                self.hub.host, self.hub.port = host, port
                with self.assertRaises(error):
                    asyncio.run(self.hub.async_fetch_devices())

    def test_invalid_json_is_translated_to_connection_error(self):
        module = importlib.import_module("z2m_offline.hub")
        response = SimpleNamespace(status=200, json=AsyncMock(side_effect=ValueError("synthetic invalid JSON")))
        class Context:
            async def __aenter__(self):
                return response

            async def __aexit__(self, *args):
                return False

        # Stub only the client-session and HTTP response boundary; no socket.
        module.aiohttp.ClientError = type("ClientError", (Exception,), {})
        module.aiohttp.ClientTimeout = lambda **kwargs: kwargs
        session = SimpleNamespace(get=lambda *args, **kwargs: Context())
        with patch.object(module, "async_get_clientsession", return_value=session):
            with self.assertRaises(module.CannotConnect):
                asyncio.run(self.hub.async_fetch_devices())
        response.json.assert_awaited_once()

    def test_websocket_uses_same_ipv6_authority_without_network(self):
        module = importlib.import_module("z2m_offline.hub")
        self.hub.host = "2001:db8::10"
        self.hub.ssl = True
        module.aiohttp.WSMsgType = SimpleNamespace(TEXT="text", CLOSE="close")
        ws = SimpleNamespace(receive=AsyncMock(return_value=SimpleNamespace(type="close", data=1000)))

        class Context:
            async def __aenter__(self):
                return ws

            async def __aexit__(self, *args):
                return False

        urls = []
        def connect(url, **kwargs):
            urls.append(url)
            return Context()

        with patch.object(module, "async_get_clientsession", return_value=SimpleNamespace(ws_connect=connect)):
            asyncio.run(self.hub._session())
        self.assertEqual(urls, ["wss://[2001:db8::10]:8090/api/v1/events"])

    def test_config_probe_requires_same_inventory_shape_as_setup_without_notifications(self):
        # Run the actual config validation function without importing HA's
        # config-flow/voluptuous UI dependencies or contacting a bridge.
        path = ROOT / "config_flow.py"
        tree = ast.parse(path.read_text())
        validate = next(node for node in tree.body
                        if isinstance(node, ast.AsyncFunctionDef) and node.name == "_validate")
        module = importlib.import_module("z2m_offline.hub")
        scope = {"Mapping": dict, "Any": object, "Zigbee2MatterHub": module.Zigbee2MatterHub,
                 "CONF_HOST": "host", "CONF_PORT": "port", "CONF_TOKEN": "token",
                 "CONF_SSL": "ssl", "CONF_VERIFY_SSL": "verify_ssl", "MODE_DIRECT": "direct"}
        exec(compile(ast.Module(body=[validate], type_ignores=[]), str(path), "exec"), scope)
        data = {"host": "fixture.invalid", "port": 8090, "token": "synthetic"}

        good = {"id": "0011223344556677", "entities": [
            {"uniqueId": "fixture", "stateKey": "dev:fixture:0011223344556677:1:state"}]}
        for malformed in ([None], [good, good],
                          [{"id": "0011223344556678", "entities": [{"uniqueId": "missing-key"}]}]):
            with self.subTest(inventory=malformed):
                with patch.object(module.Zigbee2MatterHub, "async_fetch_devices", new=AsyncMock(return_value=malformed)) as fetch:
                    with self.assertRaises(module.CannotConnect):
                        asyncio.run(scope["_validate"](self.hub.hass, data))
                    fetch.assert_awaited_once()
                self.assertEqual(self.signals, [])

        for valid in ([], [good]):
            with patch.object(module.Zigbee2MatterHub, "async_fetch_devices", new=AsyncMock(return_value=valid)) as fetch:
                asyncio.run(scope["_validate"](self.hub.hass, data))
                fetch.assert_awaited_once()
            self.assertEqual(self.signals, [])


if __name__ == "__main__":
    unittest.main()
