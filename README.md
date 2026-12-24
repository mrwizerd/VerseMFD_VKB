# VKB module for VerseMFD

LEDs follow Star Citizen's game state, and VKB buttons run game actions. Adapted from the VIRPIL module by LordSkippy. Not made or endorsed by VKB.

**Status: version 0.1.7. LED numbering with an SEM is confirmed on hardware; off works on an SEM; red is not yet confirmed.**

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

Labels are VKB's LED IDs. For modules (SEM, FSM-GA and others) the IDs depend on how they are connected: in VKBDevCfg see Global > External > External devices, column **Base**. Turn on the matching "Module LEDs" group in the editor. On a Gladiator, IDs 10 and 11 are always treated as the grip's LEDs.

## Blinking

Pick the time in VerseMFD's LED editor, in the **Blink speed** drop-down. It is set per device: how long an LED is lit, then dark. **Stick's own** uses the device's blink.

The default, and the states that blink, are near the top of `devices.json`. Restart VerseMFD after changing the file.

- `blinkMs`: the default time, 400.
- `blinkStates`: the states that blink. Add one, such as `"OPENED"`, to make LEDs blink in it.

The blink can't be faster or more precise than VerseMFD's timer. The module log shows how often it runs, a few seconds after start.

## Limits

- At most 16 LEDs per device at once (`maxLeds` in `devices.json`). pyvkb uses 12; the MSFS bridge raised it to 16. If LEDs past the 12th don't light, set it to 12.
- VKB documents no command to hand an LED back to the profile. The module switches off LEDs it lets go (modules show their dim idle). Replug the stick to restore the profile exactly.
- LEDs that your VKBDevCfg profile drives may ignore the module. The MSFS bridge needed FSM-GA LED presets set to OFF.
- Two-color LEDs: every LED but the grip's ID 10 is treated as green + red in every layout (SEM, FSM-GA); the Gladiator base (ID 0) is blue + red. Picking a color with both lights both (amber or purple).
- Pick "off" to make an LED dark. A state with no color keeps the profile's look, which on modules is a dim green.
- Gladiator POV LED (ID 11, red): any color except off lights it.
- One report of an NXT EVO found that the base LEDs ignored this kind of command, and only ID 10 responded.
- Two identical devices with the same USB name and product ID share their settings.
