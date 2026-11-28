# FLOW Bangkok

FLOW is a local, cross-platform mobility analysis console for Greater Bangkok. It opens on a live-running traffic simulation over a light street map, with satellite imagery, public camera links, and timestamped weather and road-water observations.

## Run FLOW

Install Node.js 22 LTS or newer. On Windows, double-click **START-FLOW.cmd**. On macOS or Linux, run **./run.sh**.

To start from a terminal on any platform:

~~~shell
npm ci
npm start
~~~

Open **http://127.0.0.1:4173** in a WebGL-enabled browser such as Edge, Chrome or Firefox. The server binds to this computer only. The bundled road map, model and analysis work offline after installation. Street tiles, satellite imagery, camera viewing and observed feeds need an internet connection.

Road speed lookup is available with a TomTom Traffic API key. Set `TOMTOM_API_KEY` in the server's environment before starting FLOW. In PowerShell, use `$env:TOMTOM_API_KEY = 'your-key'` and then `npm start`. On macOS or Linux, run `TOMTOM_API_KEY='your-key' npm start`. NOAA weather and POPNIX road-water observations require no key.

## Use the console

- **Map view** switches among Street, Satellite, Night and Offline. **Full metro** fits the network. Zoom in to inspect individual roads and follow simulated traffic along mapped road geometry.
- **District issues** places clickable pressure scores across the metro. Select a district for its contributing factors and busiest road. Click a road to inspect its OpenStreetMap source, test a closure or capacity change, or check a nearby TomTom segment.
- **Select map area** takes two corner clicks. The desk recalculates its rankings using road segments inside the rectangle. **Clear area** restores the metro scope.
- **Ask FLOW** reads the current model, including a route comparison on a copy of the scenario. Try **Compare Asok and Bang Na** or select a road and ask **If I close this road, can an ambulance reach a hospital?**
- **Cameras** opens the public camera list. Video pins open provider details. Press **Play public video** for an embedded webcam, or **Open publisher**. The highway CCTV directory opens the agency’s viewer with provider timestamps.
- **Flood** supports a drawn scenario that changes routing and link capacity. **Road water gauges** displays reported point measurements separately. Select the temperature in the top bar to read airport weather and measurement times.
- **Safety**, **Emergency** and **Schools** offer scenario controls. The simulation runs on launch. **Start demo** runs a reproducible tour using that engine. **Exit demo** continues in manual mode with the current scenario. **Compare plans** runs five matched trials and reports simulated outcomes.

## Data and methodology

FLOW imports 36,187 directed links from a 27 November 2026 OpenStreetMap snapshot, including arterials, tertiary roads and selected local approaches. The model groups them into 15 geographic analysis areas by proximity. The map uses OpenFreeMap street tiles, Esri World Imagery and the bundled OpenStreetMap geometry for the road overlay and routing.

The Web Worker runs a four-second traffic model with demand that varies by local time and weekday. Vehicles, queues, scenario closures, flood polygons, school pickup, safety exposure and emergency missions are simulated. The city status index is 100 minus mean district pressure. Its trend comes from the current session. The analyst and monitor summarize model state and offer comparative scenarios. Traffic calibration, hospital capacity and continuous observed congestion coverage are unavailable. Camera availability depends on each publisher.

The map workflow is inspired by [God’s Eye View](https://github.com/bilawalsidhu/gods-eye-view). The layer checkbox and top search adapt the Draw Checkbox and iOS Search Bar from [EasyUI](https://github.com/Surajmaurya1/easyui) under its [MIT license](licenses/EasyUI.txt). For observation coverage and usage terms, see [DATA_SOURCES.md](DATA_SOURCES.md).

## Verification

Run `npm test` to exercise the data adapters, routing and simulation. Install Chromium with `npx playwright install chromium` and run `npm run test:e2e` to exercise manual operations and the full demo. Local verification on macOS passed 14 Node tests and two Chrome browser tests. The browser suite uses controlled feed responses to remain reproducible. Separate local checks retrieved live NOAA weather, live Bangkok road-water data and both online basemaps. GitHub Actions defines a Windows and Linux matrix.

On the development Mac, the full-network benchmark (`node scripts/benchmark.mjs`) measured the following engine timings and payload sizes in one run per version.

| Measurement | Previous | Current |
| --- | ---: | ---: |
| Median / p95 simulation step | 6.3 / 53.6 ms | 5.6 / 59.6 ms |
| Detailed vehicles in the same map viewport | 1,101 | 461 |
| Serialized snapshot | 619,144 bytes | 602,914 bytes |
| Five matched trials | 1.95 s | 1.64 s |

The browser application is in **web/**. The OpenStreetMap extract is in **web/data/**. Use **scripts/extract-bangkok.py** with pyosmium and a Geofabrik Thailand PBF to regenerate that extract.
