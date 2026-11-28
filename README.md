# FLOW Bangkok

FLOW is a native macOS mobility decision-support prototype for central Bangkok. It runs one seeded traffic simulation behind traffic, emergency, motorcycle safety, flood and school pickup workspaces.

## Launch

Requirements are macOS 14 or later and Xcode 16 or later with the macOS SDK selected. The project was built with Xcode's Swift 6.4 toolchain and macOS 27 SDK. It has no package dependencies.

From the project directory, run:

~~~bash
./run.sh
~~~

The script builds and opens .build/FLOW.app. You can also open Package.swift in Xcode, select the FLOW scheme and run on My Mac. The offline schematic appears immediately while Apple Maps loads. Choose Layers → Basemap or use Settings to switch map styles or stay offline. The schematic remains available if Apple map loading fails or times out.

Select **Start scenario demo** for the seven-act sequence. At **Optimise city**, run the trials immediately or wait eight seconds for automatic evaluation. Results open at the end. **Inspect the evidence** shows all six trials and any rejections. See [DEMO_SCRIPT.md](DEMO_SCRIPT.md) for narration.

## Manual controls

| Workspace | What to try |
| --- | --- |
| Overview | Click a road to inspect the directed link. Open an event's evidence and apply its simulated intervention. |
| Traffic | Add or remove a lane obstruction, coordinate signals, or test bus stop relocation. |
| Emergency | Choose an origin and hospital, dispatch an ambulance and request a green corridor. |
| Safety | Reduce visibility and inspect the factors behind motorcycle exposure. Apply the conflict-approach intervention. |
| Flood | Trigger flash flooding, change intensity and the closure threshold, or clear the rain. |
| Schools | Set the synthetic cohort, start pickup and compare baseline with staggered departures. |
| Simulation Lab | Change demand, motorcycle share, road capacity and signal cycle. Select a link for a manual closure, compare six plans, or export JSON or CSV. |
| Data Sources | Inspect provenance and provider availability. |

The map supports drag, trackpad zoom, zoom buttons, a corridor overview and a Bangkok-wide view. Settings provide rotation and supported Apple Maps pitch and traffic options. Playback offers 1×, 5×, 10× and 30×. Space toggles playback, Command–Shift–R resets the city, Command–Shift–D restarts the demo and Command–Shift–P toggles Presentation Mode.

## How the model works

- The 20-junction, 62-link graph uses an illustrative central Bangkok topology with estimated lanes, capacities, signal phases and speed limits. Cars, motorcycles, buses and ambulances take dynamic Dijkstra routes. The time step is two simulated seconds.
- Vehicles move at occupancy-dependent speeds and queue behind traffic, signals and full downstream links. Capacity changes take effect for new admissions immediately. Existing vehicles drain when space and signals allow. The display offsets directions to the left according to Thailand's traffic convention. Intersections group approaches into two mutually exclusive phases, with a ten-second minimum green and a four-second all-red clearance.
- Flood depth, affected roads and motorcycle exposure are simulated. Closing a road removes it from routing while vehicles already on it can evacuate at reduced speed. Emergency priority extends or requests a compatible phase and restores normal scheduling after passage. Pickup staggering changes when synthetic vehicles enter the same graph and can move a subset to a demonstration annex.
- The optimiser clones an identical snapshot for baseline and five candidates. Each trial runs for 12 simulated minutes with the same seeded background arrivals and disruptions. The objective weights emergency travel, delay, completion, spillback, model-based motorcycle exposure, pickup queues and reachable paths. Guardrails reject loss of ambulance access, ambulance arrivals more than 12 seconds slower than baseline, reduced network reachability or a completion-rate drop greater than ten percentage points. The current plan can win.
- Comparison delay includes time lost by incomplete vehicles and pending entries. A common cohort includes vehicles already moving or queued, new background departures and all remaining pickup participants. Ambulance travel is elapsed simulated time from dispatch. Motorcycle exposure is score-weighted motorcycle-minutes. Explanations are generated from rule-based observations and trial measurements.

The model is a planning prototype with approximate routing topology, abstract signal movements and uncalibrated flood and road-safety inputs. Video detection, live weather, numerical traffic feeds and historical observations are unavailable in this build. The app has no connection to emergency services or traffic infrastructure. See [DATA_SOURCES.md](DATA_SOURCES.md).

## Verification

Run the automated engine tests with:

~~~bash
./scripts/test.sh
~~~

On a Mac with an active desktop session, launch the app's native verification mode:

~~~bash
./run.sh --verify-app "$PWD/.build/verification"
~~~

It checks offline startup, playback and pause, all five modules, the asynchronous optimiser and the ambulance arrival. It then checks that Apple Maps either renders or automatically returns to the offline map. The app writes **overview.png**, **results.png** and **report.json** to the output directory, then closes that verification instance. A successful Apple render also writes **apple-maps.png**. A failure writes **error.txt**.

The project is split between Sources/FlowCore for model, routing, trials and the demo sequence, Sources/FlowApp for native UI and MapKit, and Tests/FlowCoreTests for regression coverage.
