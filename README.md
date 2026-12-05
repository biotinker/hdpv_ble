# HD PowerView Support via BLE for Home Assistant

[![GitHub Release][releases-shield]][releases]
[![License][license-shield]](LICENSE)

 A Home Assistant integration to support Hunter Douglas Powerview devices via Bluetooth

> [!WARNING]
> - This integration is under development!
> - Test coverage is low, malfunction might occur. 
> - Only devices that are **not** added to the app are controlable. It is possible to add them to the app if you just want to monitor the status (position, battery) in Home Assistant.
> - Currently only position change is supported (e.g., no tilt)

## Features
- Zero configuration
- Supports [ESPHome Bluetooth proxy](https://esphome.io/components/bluetooth_proxy)

### Supported Devices

Type* | Description
-- | -- 
1  | Designer Roller
4  | Roman
5  | Bottom Up
6  | Duette
10 | Duette and Applause SkyLift
19 | Provenance Woven Wood
31, 32, 84 | Vignette
42 | M25T Roller Blind
49 | AC Roller
52 | Banded Shades
53 | Sonnette

\*) Type can be found in the PowerView app under *product info*, *type ID*

### Provided Information
The integration provides the following information about the battery

Platform | Description | Unit | Details
-- | -- | -- | --
`binary_sensor` | battery charging indicator | `bool` | true if battery is charging
`cover` | view/control position | `%` | percentage cover is open (100% is open)
`sensor` | SoC (state of charge) | `%` | range 100% (full), 50%, 20%, 0% (battery empty)

## Installation
### Automatic
Installation can be done using [HACS](https://hacs.xyz/) by [adding a custom repository](https://hacs.xyz/docs/faq/custom_repositories/).

[![Open your Home Assistant instance and open a repository inside the Home Assistant Community Store.](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=patman15&repository=hdpv_ble&category=Integration)

### Manual
1. Using the tool of choice open the directory (folder) for your HA configuration (where you find `configuration.yaml`).
1. If you do not have a `custom_components` directory (folder) there, you need to create it.
1. In the `custom_components` directory (folder) create a new folder called `hunterdouglas_powerview_ble`.
1. Download _all_ the files from the `custom_components/hunterdouglas_powerview_ble/` directory (folder) in this repository.
1. Place the files you downloaded in the new directory (folder) you created.
1. Restart Home Assistant
1. In the HA UI go to "Configuration" -> "Integrations" click "+" and search for "Hunter Douglas PowerView (BLE)"

## Dashboard cards for top-down/bottom-up shades
Top-down/bottom-up shades are exposed as two cover entities, one per rail. The integration ships two dashboard cards that show both rails in a window drawing, where a rail is moved by dragging it:

- `custom:powerview-tdbu-card` ("PowerView Top-Down/Bottom-Up" in the card picker) shows only the window drawing.
- `custom:powerview-tdbu-controls-card` ("PowerView Top-Down/Bottom-Up with controls") adds a title, the position of each rail and raise / stop / lower buttons next to the drawing.

The cards are loaded automatically, no extra resource needs to be added. Pick one in the card picker or add it in YAML:

```yaml
type: custom:powerview-tdbu-card
bottom_entity: cover.xxx_bottom_rail
top_entity: cover.xxx_top_rail
```

Key | Required | Default | Description
-- | -- | -- | --
`bottom_entity` | yes | | cover entity of the bottom rail
`top_entity` | yes | | cover entity of the top rail
`name` | no | device name | title shown in the header of the controls card
`invert_bottom` | no | `false` | flip the direction of the bottom rail in the drawing
`invert_top` | no | `false` | flip the direction of the top rail in the drawing

The cards assume bottom rail 0% = at the sill, 100% = at the top, and top rail 0% = at the top, 100% = at the sill. If a rail moves the wrong way in the drawing, set the matching `invert_*` option.

> [!NOTE]
> After updating the integration and restarting Home Assistant, reload the dashboard page (or restart the companion app) to get the new cards.


## Outlook
- Add support for encryption
- Allow parallel usage to PowerView app as "remote"
- Add support for tilt function
- Add support for further device types

## Troubleshooting
In case you have severe troubles,

- please enable the debug protocol for the integration,
- reproduce the issue,
- disable the log (Home Assistant will prompt you to download the log), and finally
- [open an issue](https://github.com/patman15/hdpv_ble/issues/new?assignees=&labels=Bug&projects=&template=bug.yml) with a good description of what happened and attach the log.

[license-shield]: https://img.shields.io/github/license/patman15/hdpv_ble.svg?style=for-the-badge
[releases-shield]: https://img.shields.io/github/release/patman15/hdpv_ble.svg?style=for-the-badge
[releases]: https://github.com//patman15/hdpv_ble/releases
