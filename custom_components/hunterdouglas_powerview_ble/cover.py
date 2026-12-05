"""Hunter Douglas Powerview cover."""

from typing import Any, Final

from bleak.exc import BleakError
from homeassistant.components.bluetooth.passive_update_coordinator import (
    PassiveBluetoothCoordinatorEntity,
)
from homeassistant.components.cover import (
    ATTR_CURRENT_POSITION,
    ATTR_CURRENT_TILT_POSITION,
    ATTR_POSITION,
    ATTR_TILT_POSITION,
    CoverDeviceClass,
    CoverEntity,
    CoverEntityFeature,
)
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.device_registry import DeviceInfo, format_mac
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .api import ATTR_POSITION2, CLOSED_POSITION, OPEN_POSITION
from .const import DOMAIN, HOME_KEY, LOGGER
from .coordinator import PVCoordinator

# errors raised by the API when a command fails
CMD_ERRORS: Final = (BleakError, TimeoutError)


async def async_setup_entry(
    _hass: HomeAssistant,
    config_entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up the demo cover platform."""

    coordinator: PVCoordinator = config_entry.runtime_data
    model: Final = coordinator.dev_details.get("model")
    if model == "8":  # top down, bottom up: one entity per rail
        async_add_entities(
            [PowerViewCoverBottomRail(coordinator), PowerViewCoverTopRail(coordinator)]
        )
    elif model in ["51", "62"]:
        async_add_entities([PowerViewCoverTilt(coordinator)])
    else:
        async_add_entities([PowerViewCover(coordinator)])


class PowerViewCover(PassiveBluetoothCoordinatorEntity[PVCoordinator], CoverEntity):  # type: ignore[reportIncompatibleVariableOverride]
    """Representation of a PowerView shade with Up/Down functionality only."""

    _attr_has_entity_name = True
    _attr_device_class = CoverDeviceClass.SHADE
    _attr_name = CoverDeviceClass.SHADE
    _attr_supported_features = (
        CoverEntityFeature.OPEN
        | CoverEntityFeature.CLOSE
        | CoverEntityFeature.SET_POSITION
        | CoverEntityFeature.STOP
    )
    _unique_id_suffix: str = CoverDeviceClass.SHADE
    # rail controlled by this entity: coordinator data key, set_position() argument
    _data_key: str = ATTR_CURRENT_POSITION
    _set_arg: str = "pos1"
    # True: HA position = 100 - shade position (in both directions)
    _inverted: bool = False
    # use the shade wide is_opening/is_closing flags from the advertisement
    _use_adv_motion: bool = True

    def __init__(
        self,
        coordinator: PVCoordinator,
    ) -> None:
        """Initialize the shade."""
        LOGGER.debug("%s: init() %s", coordinator.name, type(self).__name__)
        self._coord: PVCoordinator = coordinator
        self._attr_device_info = self._coord.device_info
        self._target_position: int | None = self.current_cover_position
        self._attr_unique_id = (
            f"{DOMAIN}_{format_mac(self._coord.address)}_{self._unique_id_suffix}"
        )
        super().__init__(coordinator)

    @property
    def device_info(self) -> DeviceInfo:  # type: ignore[reportIncompatibleVariableOverride]
        """Return the device_info of the device."""
        return self._coord.device_info

    def _is_moving(self, adv_flag: str, direction: int) -> bool:
        """Return if the cover moves in direction (1: opening, -1: closing)."""
        if self._use_adv_motion and self._coord.data.get(adv_flag):
            return True
        pos: Final = self.current_cover_position
        return (
            isinstance(self._target_position, int)
            and isinstance(pos, int)
            and (self._target_position - pos) * direction > 0
            and self._coord.api.is_connected
        )

    @property
    def is_opening(self) -> bool | None:  # type: ignore[reportIncompatibleVariableOverride]
        """Return if the cover is opening or not."""
        return self._is_moving("is_opening", 1)

    @property
    def is_closing(self) -> bool | None:  # type: ignore[reportIncompatibleVariableOverride]
        """Return if the cover is closing or not."""
        return self._is_moving("is_closing", -1)

    @property
    def is_closed(self) -> bool | None:  # type: ignore[reportIncompatibleVariableOverride]
        """Return if the cover is closed."""
        pos: Final = self.current_cover_position
        return pos == CLOSED_POSITION if pos is not None else None

    @property
    def supported_features(self) -> CoverEntityFeature:  # type: ignore[reportIncompatibleVariableOverride]
        """Flag supported features, disable control if encryption is needed."""
        if (
            self._coord.data.get("home_id") and len(HOME_KEY) != 16
        ) or self._coord.data.get("battery_charging"):
            return CoverEntityFeature(0)

        return super().supported_features

    @property
    def current_cover_position(self) -> int | None:  # type: ignore[reportIncompatibleVariableOverride]
        """Return current position of cover.

        None is unknown, 0 is closed, 100 is fully open.
        """
        pos: Final = self._coord.data.get(self._data_key)
        if pos is None:
            return None
        pos_ha: Final = round(OPEN_POSITION - pos if self._inverted else pos)
        return max(CLOSED_POSITION, min(OPEN_POSITION, pos_ha))

    async def _async_move(self, target: int, disconnect: bool = True) -> None:
        """Move the rail of this entity to target (HA position), others unchanged."""
        self._target_position = target
        await self._coord.api.set_position(
            **{self._set_arg: OPEN_POSITION - target if self._inverted else target},
            disconnect=disconnect,
        )
        self.async_write_ha_state()

    async def async_set_cover_position(self, **kwargs: Any) -> None:
        """Move the cover to a specific position."""
        target_position: Final = kwargs.get(ATTR_POSITION)
        if target_position is not None:
            LOGGER.debug("set cover to position %f", target_position)
            if self.current_cover_position == round(target_position) and not (
                self.is_closing or self.is_opening
            ):
                return
            try:
                await self._async_move(round(target_position))
            except CMD_ERRORS as err:
                LOGGER.error(
                    "Failed to move cover '%s' to %f%%: %s",
                    self.name,
                    target_position,
                    err,
                )

    def _reset_target_position(self) -> None:
        self._target_position = None

    async def async_open_cover(self, **kwargs: Any) -> None:
        """Open the cover."""
        LOGGER.debug("open cover")
        if self.current_cover_position == OPEN_POSITION:
            return
        try:
            await self._async_move(OPEN_POSITION, disconnect=False)
        except CMD_ERRORS as err:
            LOGGER.error("Failed to open cover '%s': %s", self.name, err)
            self._reset_target_position()

    async def async_close_cover(self, **kwargs: Any) -> None:
        """Close the cover."""
        LOGGER.debug("close cover")
        if self.current_cover_position == CLOSED_POSITION:
            return
        try:
            await self._async_move(CLOSED_POSITION, disconnect=False)
        except CMD_ERRORS as err:
            LOGGER.error("Failed to close cover '%s': %s", self.name, err)
            self._reset_target_position()

    async def async_stop_cover(self, **kwargs: Any) -> None:
        """Stop the cover."""
        LOGGER.debug("stop cover")
        try:
            await self._coord.api.stop()
            self._reset_target_position()
            self.async_write_ha_state()
        except CMD_ERRORS as err:
            LOGGER.error("Failed to stop cover '%s': %s", self.name, err)


# Rail mapping observed on a type 8 shade: the first position field is the top
# rail (0: at the top, 100: lowered to the sill), the second one the bottom rail
# (0: at the sill, 100: raised to the top). Both are 0 with the shade closed.
class PowerViewCoverBottomRail(PowerViewCover):
    """Bottom rail of a top down, bottom up shade (type 8)."""

    _attr_name = "Bottom rail"
    _unique_id_suffix = CoverDeviceClass.SHADE  # keep ID of former single entity
    _data_key = ATTR_POSITION2
    _set_arg = "pos2"
    _inverted = False
    _use_adv_motion = False


class PowerViewCoverTopRail(PowerViewCover):
    """Top rail of a top down, bottom up shade (type 8)."""

    _attr_name = "Top rail"
    _unique_id_suffix = "top_rail"
    _data_key = ATTR_CURRENT_POSITION
    _set_arg = "pos1"
    _inverted = False
    _use_adv_motion = False


class PowerViewCoverTilt(PowerViewCover):
    """Representation of a PowerView shade with additional tilt functionality."""

    _attr_supported_features = (
        CoverEntityFeature.OPEN
        | CoverEntityFeature.CLOSE
        | CoverEntityFeature.STOP
        | CoverEntityFeature.SET_POSITION
        | CoverEntityFeature.OPEN_TILT
        | CoverEntityFeature.CLOSE_TILT
        | CoverEntityFeature.STOP_TILT
        | CoverEntityFeature.SET_TILT_POSITION
    )

    @property
    def current_cover_tilt_position(self) -> int | None:  # type: ignore[reportIncompatibleVariableOverride]
        """Return current tilt of cover.

        None is unknown
        """
        pos: Final = self._coord.data.get(ATTR_CURRENT_TILT_POSITION)
        return round(pos) if pos is not None else None

    async def async_set_cover_tilt_position(self, **kwargs: Any) -> None:
        """Move the tilt to a specific position."""

        if isinstance(target_position := kwargs.get(ATTR_TILT_POSITION), int):
            LOGGER.debug("set cover tilt to position %i", target_position)
            if self.current_cover_tilt_position == target_position:
                return

            try:
                await self._coord.api.set_position(tilt=target_position)
                self.async_write_ha_state()
            except CMD_ERRORS as err:
                LOGGER.error(
                    "Failed to tilt cover '%s' to %i%%: %s",
                    self.name,
                    target_position,
                    err,
                )

    async def async_stop_cover_tilt(self, **kwargs: Any) -> None:
        """Stop the cover."""
        await self.async_stop_cover(**kwargs)

    async def async_open_cover_tilt(self, **kwargs: Any) -> None:
        """Open the cover tilt."""
        LOGGER.debug("open cover tilt")
        _kwargs = {**kwargs, ATTR_TILT_POSITION: OPEN_POSITION}
        await self.async_set_cover_tilt_position(**_kwargs)

    async def async_close_cover_tilt(self, **kwargs: Any) -> None:
        """Close the cover tilt."""
        LOGGER.debug("close cover tilt")
        _kwargs = {**kwargs, ATTR_TILT_POSITION: CLOSED_POSITION}
        await self.async_set_cover_tilt_position(**_kwargs)
