"""Offline test of the Home Assistant diagnostics hook with synthetic hub data."""
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace
import unittest


HOOK = Path(__file__).resolve().parents[2] / "custom_components" / "zigbee2matter" / "diagnostics.py"


class DiagnosticsTests(unittest.IsolatedAsyncioTestCase):
    async def get_report(self, hub):
        self.assertTrue(HOOK.is_file(), "Home Assistant diagnostics hook is missing")
        spec = importlib.util.spec_from_file_location("z2m_diagnostics", HOOK)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        entry = SimpleNamespace(
            runtime_data=hub,
            data={"host": "private.example", "token": "private-token"},
            options={"mode": "private-option"},
        )
        # The actual hook must need neither a HA server nor network access.
        return await module.async_get_config_entry_diagnostics(None, entry)

    async def test_connected_cached_summary_is_shareable(self):
        hub = SimpleNamespace(
            connected=True, mode="hybrid", ssl=True, verify_ssl=False,
            host="private.example", _token="private-token",
            devices={"private-device": {"name": "private-room"}},
            entities={"private-entity": {"friendly_name": "private-name"}},
            hidden=[{"uniqueId": "private-hidden"}],
            states={"private-key": {"value": {"temperature": 36.5}}},
        )
        report = await self.get_report(hub)
        self.assertEqual(report, {
            "source": "cached", "connected": True, "mode": "hybrid",
            "tls": True, "tls_verification": False,
            "devices": 1, "entities": 1, "hidden_entities": 1,
            "cached_states": 1,
        })
        self.assertNotIn("private", json.dumps(report))
        self.assertEqual(hub.states["private-key"]["value"]["temperature"], 36.5)

    async def test_disconnected_empty_cache_does_not_imply_online(self):
        hub = SimpleNamespace(
            connected=False, mode="direct", ssl=False, verify_ssl=True,
            devices={}, entities={}, hidden=[], states={},
        )
        report = await self.get_report(hub)
        self.assertFalse(report["connected"])
        self.assertEqual(report["source"], "cached")
        self.assertEqual(report["devices"], 0)
        self.assertEqual(report["entities"], 0)
        self.assertEqual(report["hidden_entities"], 0)
        self.assertEqual(report["cached_states"], 0)
        self.assertIsNone(report["tls_verification"])

    async def test_unloaded_integration_returns_explicit_unavailable(self):
        self.assertEqual(await self.get_report(None), {"source": "unavailable"})

    async def test_unknown_mode_does_not_export_raw_value(self):
        hub = SimpleNamespace(
            connected=False, mode="private-unexpected", ssl=False, verify_ssl=False,
            devices={}, entities={}, hidden=[], states={},
        )
        report = await self.get_report(hub)
        self.assertEqual(report["mode"], "unknown")
        self.assertNotIn("private", json.dumps(report))


if __name__ == "__main__":
    unittest.main()
