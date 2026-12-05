"""The Hunter Douglas PowerView (BLE) integration.

@author: patman15
@license: Apache-2.0 license
"""

from pathlib import Path
from typing import Final

from bleak.exc import BleakError
from homeassistant.components.bluetooth import async_ble_device_from_address
from homeassistant.components.frontend import add_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryError, ConfigEntryNotReady
import homeassistant.helpers.config_validation as cv
from homeassistant.helpers.typing import ConfigType
from homeassistant.loader import async_get_integration

from .const import DOMAIN, LOGGER
from .coordinator import PVCoordinator

PLATFORMS: list[Platform] = [Platform.BINARY_SENSOR, Platform.COVER, Platform.SENSOR]
CONFIG_SCHEMA: Final = cv.config_entry_only_config_schema(DOMAIN)

# bundled Lovelace card (www/powerview-tdbu-card.js)
URL_BASE: Final[str] = f"/{DOMAIN}"
CARD_FILENAME: Final[str] = "powerview-tdbu-card.js"

type ConfigEntryType = ConfigEntry[PVCoordinator]


async def async_setup(hass: HomeAssistant, _config: ConfigType) -> bool:
    """Serve the bundled dashboard card and load it in the frontend."""
    integration = await async_get_integration(hass, DOMAIN)
    www: Final = Path(__file__).parent / "www"
    await hass.http.async_register_static_paths(
        [StaticPathConfig(URL_BASE, str(www), False)]
    )
    # the modification time makes the URL change whenever the card file is
    # replaced, so browsers load the new card instead of a cached copy
    mtime: Final[int] = await hass.async_add_executor_job(
        lambda: int((www / CARD_FILENAME).stat().st_mtime)
    )
    add_extra_js_url(
        hass, f"{URL_BASE}/{CARD_FILENAME}?v={integration.version}-{mtime}"
    )
    LOGGER.debug("Registered frontend module %s/%s", URL_BASE, CARD_FILENAME)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntryType) -> bool:
    """Set up BT Battery Management System from a config entry."""
    LOGGER.debug("Setup of %s", repr(entry))

    if entry.unique_id is None:
        raise ConfigEntryError("Missing unique ID for device.")

    ble_device = async_ble_device_from_address(
        hass=hass, address=entry.unique_id, connectable=True
    )

    if not ble_device:
        raise ConfigEntryNotReady(
            f"Could not find PowerView device ({entry.unique_id}) via Bluetooth"
        )

    coordinator = PVCoordinator(hass, ble_device, entry.data.copy())
    try:
        await coordinator.query_dev_info()
    except BleakError as err:
        raise ConfigEntryNotReady("Unable to query device info.") from err

    # Insert the coordinator in the global registry
    hass.data.setdefault(DOMAIN, {})
    entry.runtime_data = coordinator
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    entry.async_on_unload(coordinator.async_start())
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntryType) -> bool:
    """Unload a config entry."""
    unload_ok = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)

    LOGGER.debug("Unloaded config entry: %s, ok? %s!", entry.unique_id, str(unload_ok))
    return unload_ok


async def async_migrate_entry(
    _hass: HomeAssistant, config_entry: ConfigEntryType
) -> bool:
    """Migrate old entry."""

    if config_entry.version > 1:
        # This means the user has downgraded from a future version
        LOGGER.debug("Cannot downgrade from version %s", config_entry.version)
        return False

    LOGGER.debug("Migrating from version %s", config_entry.version)

    return False
