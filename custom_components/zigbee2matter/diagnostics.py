"""Privacy-preserving, cached Home Assistant integration diagnostics."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from homeassistant.core import HomeAssistant

    from . import Zigbee2MatterConfigEntry


async def async_get_config_entry_diagnostics(
    hass: HomeAssistant, config_entry: Zigbee2MatterConfigEntry
) -> dict[str, Any]:
    """Return aggregate diagnostics without contacting the bridge.

    Use an explicit allowlist instead of serializing configuration, device
    inventory or state. The report is a cache snapshot, not a connectivity test.
    """
    hub = getattr(config_entry, "runtime_data", None)
    if hub is None:
        return {"source": "unavailable"}

    return {
        "source": "cached",
        "connected": hub.connected,
        "mode": hub.mode if hub.mode in ("direct", "hybrid") else "unknown",
        "tls": hub.ssl,
        "tls_verification": hub.verify_ssl if hub.ssl else None,
        "devices": len(hub.devices),
        "entities": len(hub.entities),
        "hidden_entities": len(hub.hidden),
        "cached_states": len(hub.states),
    }
