# Airband: VHF ATC radio simulator 📻✈️

Fly an IFR departure using nothing but the VHF radio. You're the pilot of Cessna **N347KL** at Kestrel International: copy the ATIS, get your clearance, taxi, take off, and get handed from controller to controller until Harbor Center picks you up 100 nm away.

**▶ Play it in your browser: https://hussainzia.github.io/airband-vhf-radio-sim/**

![Climbing out at 8,000 ft, inside Harbor Center's radio range](docs/climb.png)

It runs in the browser with no build step, no dependencies and no server.

## What's simulated

| | |
|---|---|
| **Line-of-sight propagation** | VHF only works while the antennas can "see" each other: range = 1.23 × (√h₁ + √h₂) nm. On the ground you can't hear Harbor Center 100 nm away. Climb, and it fades in: readability 1, 2, … 5. The dashed rings on the map show each station's range at your current altitude. |
| **Signal and readability** | Free-space path loss plus a diffraction fade near the horizon give a signal level in dBm. That drives the S-meter, the R1–R5 readability, how much hiss you hear, and whether words drop out of what you receive. |
| **8.33 kHz channel spacing** | The radio tunes real 8.33 channel names (127.855 is actually 127.850 MHz). Names ending in .x20 don't exist, the inner knob wraps without carrying into the MHz, and you can switch to 25 kHz mode. |
| **ATC that checks your readbacks** | Read back a clearance without the squawk and you get *"N347KL, negative. Squawk 2606."* Forget your callsign, call the wrong facility, or skip a frequency-change readback, and it's noted in your debrief. |
| **Blocked transmissions** | Press transmit while someone else is talking and both get blocked: you hear the heterodyne squeal, and the controller asks *"Blocked, say again."* |
| **A living frequency** | Other aircraft request pushback, get cleared to land, and read back their own clearances. Landing traffic is really on final, so Tower may make you hold short for it. |
| **ATIS** | A continuous recorded broadcast with randomized weather and information letter. Report the letter on first contact. |
| **Proper phraseology** | Controllers *say* "one two four decimal three five", "two niner niner two", "eight thousand" and "November three four seven Kilo Lima" (browser speech synthesis), while the log shows the written form. |

## How to fly

![On the apron, listening to the ATIS](docs/ground.png)

1. **Power on.** The radio is already on the ATIS (127.855). Listen for the information letter.
2. **Delivery, 121.730.** Request your IFR clearance and read it back (destination, altitude, departure frequency, squawk).
3. **Ground, 121.9.** Request taxi and read back the hold-short instruction. The aircraft taxis by itself; use ×4/×8 sim speed.
4. **Tower, 118.3.** Report ready, then read back the takeoff clearance.
5. **Departure, 124.35.** After the handoff, check in with your altitude and read back the climb to 8,000.
6. **Harbor Center, 132.605.** Check in once Departure sends you, which only happens when you're high enough to reach Center by radio.

Type calls yourself in standard phraseology (spoken-style digits work too: *"one two four decimal three five"*), or press **Suggest the call**. Tune by putting a frequency in STBY with the knob (scroll it, or click its left or right side) or by clicking the frequency card, then press ⇄ (or `X`). Transmit with `Ctrl`+`Enter`.

## Run it locally

ES modules need to be served over HTTP, so opening the file directly won't work:

```bash
git clone https://github.com/hussainzia/airband-vhf-radio-sim.git
cd airband-vhf-radio-sim
python3 -m http.server 8080    # then open http://localhost:8080
```

Add `?seed=42` to the URL to replay the same weather, squawk and traffic.

## How it's built

```
src/
  channels.js     8.33/25 kHz channel names, carriers, knob stepping
  propagation.js  radio horizon, path loss, readability, S-meter
  phraseology.js  written → spoken ("124.35" → "one two four decimal three five")
                  and spoken → checkable ("November three four seven…" → "n347kl")
  engine.js       the world: ATC state machine, readback checks, traffic,
                  chatter, aircraft kinematics, transmission timeline
  audio.js        WebAudio hiss, squelch tail, heterodyne, speech synthesis
  map.js          canvas airport diagram and coverage rings
  app.js          UI wiring
```

The engine has no DOM or audio dependencies. Radio timing runs in real seconds, and aircraft movement runs in sim seconds so it can be sped up. That means the whole simulation runs headless in Node.

## Tests

```bash
npm test     # node --test, no dependencies
```

Besides unit tests for channels, propagation and phraseology parsing, the suite **flies the complete departure** for several random seeds. A scripted pilot follows the coach, waits for a quiet frequency and reads everything back. The test then checks that the flight reaches Harbor Center with every objective met and zero mistakes. It also checks the failure paths: no callsign, an incomplete readback, out-of-range calls, and blocked transmissions.

## Notes

- Kestrel International, Harbor City, the frequencies and the airlines are all **fictional**. This is a learning toy that captures the feel of radio work. It is not training material for real-world flying.
- The LCD fonts are [DSEG](https://www.keshikan.net/fonts-e.html) by keshikan (SIL Open Font License, see `assets/fonts/`).
- Speech uses your browser's built-in voices, so it sounds different on Chrome, Safari, Edge and Firefox.

## License

MIT
