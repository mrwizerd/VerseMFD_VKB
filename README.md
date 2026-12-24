# VKB module for VerseMFD

LEDs follow Star Citizen's game state, and VKB buttons run game actions. Adapted from the VIRPIL module by LordSkippy. Not made or endorsed by VKB.

**Status: version 0.1.14. LED numbering with an SEM is confirmed on hardware; off works on an SEM; red is not yet confirmed.**

## Install

1. Unzip so that the files are in `%LOCALAPPDATA%\VerseMFD\modules\vkb`.
2. Restart VerseMFD and turn the module on.
3. Close other programs that set VKB LEDs (the MSFS bridge, MobiFlight, a Joystick Gremlin LED plugin). Each would overwrite the others.

## First test

1. **Device listed:** your stick shows in the LED editor.
2. **Identify:** point at an LED. It should blink white. If nothing happens, check the VerseMFD log.
3. **Color:** set one LED to follow Master mode, then change mode in game.
4. **Restore:** quit VerseMFD. The LED should stop showing the module's color (modules show a dim green). Replug the stick to restore your profile exactly.
5. **Buttons:** add one button with a harmless action.

## LED numbers

Labels are VKB's LED IDs. For modules (SEM, FSM-GA and others) the IDs depend on how they are connected: in VKBDevCfg see Global > External > External devices, column **Base**. Turn on the matching "Module LEDs" group in the editor.

## Several events on one LED

In the LED editor, switch on **Stick: 2nd event**. It lists the same LEDs again, each with its own event and colors. Switching it on also offers **Stick: 3rd event**. Module LED groups work the same way.

The highest event that has a color for its current state wins: 3rd over 2nd over 1st. Leave a state without a color to let the event below show. **Off** counts as a color and makes the LED dark.

## Blinking

The color picker has three extra rows of squares below the normal ones. A color from them blinks, for that LED and state only:

| Row | Lit, then dark |
| --- | --- |
| 4th | 150 ms |
| 5th | 400 ms |
| 6th | 1000 ms |

To change a time, edit `blinkRows` in `devices.json` and restart VerseMFD.

A plain color still blinks while something moves or flashes. That default is near the top of `devices.json`; restart VerseMFD after changing it.

- `blinkMs`: the default time, 400.
- `blinkStates`: the states that blink. Add one, such as `"OPENED"`, to make LEDs blink in it.

The blink can't be faster or more precise than VerseMFD's timer. The module log shows how often it runs, a few seconds after start.

## Limits

- At most 16 LEDs per device at once (`maxLeds` in `devices.json`). pyvkb uses 12; the MSFS bridge raised it to 16. If LEDs past the 12th don't light, set it to 12.
- VKB documents no command to hand an LED back to the profile. The module switches off LEDs it lets go (modules show their dim idle). Replug the stick to restore the profile exactly.
- LEDs that your VKBDevCfg profile drives may ignore the module. The MSFS bridge needed FSM-GA LED presets set to OFF.
- Two-color LEDs: module LEDs are treated as green + red; the base (ID 0) is blue + red. Picking a color with both lights both (amber or purple).
- Pick "off" to make an LED dark. A state with no color keeps the profile's look, which on modules is a dim green.
- IDs 10 and 11 are listed twice. Under **Stick** they are the grip's LEDs (10 RGB, 11 red). For a module LED at 10 or 11, such as on an FSM-GA, switch on **Alternate Settings for IDs 10-11** and set it there, not under Stick.
- One report of an NXT EVO found that the base LEDs ignored this kind of command, and only ID 10 responded.
- Two identical devices with the same USB name and product ID share their settings.
