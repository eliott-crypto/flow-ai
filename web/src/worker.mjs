import { inspectAccessibility } from './analyst-tools.mjs';
import { createMonitor } from './monitor.mjs';
import { createNetwork, Simulation, compareStrategies, planObservedRoutes } from './simulation.mjs';

let graph;
let city;
let playing = true;
let simulationActive = false;
let speed = 5;
let context = {};
let demo = null;
let credit = 0;
let lastTime = performance.now();
let lastPublish = 0;
let monitor = createMonitor();
let events = [];
let lastScan = -Infinity;

const acts = [
  { t: 0, name: 'Metro overview', place: null },
  { t: 124, name: 'School pickup', place: 10 },
  { t: 248, name: 'Flooding across Bangkok', place: null },
  { t: 372, name: 'Motorcycle risk', place: 14 },
  { t: 496, name: 'Ambulance dispatched', place: 14 },
  { t: 552, name: 'Evaluate interventions', place: null },
  { t: 1012, name: 'Measured results', place: null },
];

function publish() {
  if (!city) return;
  const state = city.snapshot(context);
  if (state.metrics.time - lastScan >= 12 || lastScan === -Infinity) {
    events = monitor(!context.bounds ? state :
      { ...state, reports: city.districts() });
    lastScan = state.metrics.time;
  }
  self.postMessage({
    type: 'state', ...state, events, playing, speed,
    demo: demo && { ...demo, ...acts[demo.act] },
  });
  lastPublish = performance.now();
}

function reset(isDemo = false) {
  city = new Simulation(graph, isDemo ? {} : { epoch: Date.now() });
  monitor = createMonitor();
  lastScan = -Infinity;
  demo = null;
  credit = 0;
  playing = true;
  speed = 5;
}

function beginDemo() {
  reset(true);
  speed = 10;
  demo = { act: 0, pauseAt: null, result: null };
  self.postMessage({ type: 'act', act: demo.act, ...acts[demo.act] });
}

function step() {
  city.step();
  if (!demo || demo.act >= acts.length - 1) return;
  const next = acts[demo.act + 1];
  if (city.time < next.t) return;
  demo.act++;
  if (demo.act === 1) city.triggerSchool(10, true);
  if (demo.act === 2) city.setRain(0.92);
  if (demo.act === 3) {
    city.parameters.visibility = 0.43;
    city.obstruction = graph.incoming[14].find(id => graph.roads[id].rank <= 2) ?? graph.incoming[14][0];
  }
  if (demo.act === 4) city.sendAmbulance(14, 17);
  if (demo.act === 5) demo.pauseAt = performance.now();
  if (demo.act === 6) {
    playing = false;
    if (demo.result) self.postMessage({ type: 'show-results', comparison: demo.result });
  }
  self.postMessage({ type: 'act', act: demo.act, ...next });
}

function trial() {
  self.postMessage({ type: 'evaluating' });
  const start = performance.now();
  const comparison = compareStrategies(city);
  comparison.wallSeconds = (performance.now() - start) / 1000;
  if (demo?.pauseAt !== null && demo?.act === 5) {
    demo.pauseAt = null;
    demo.result = comparison;
    city.apply(comparison.best.strategy);
  }
  self.postMessage({ type: 'trials', comparison, open: !demo });
}

self.onmessage = ({ data }) => {
  try {
    if (data.type === 'load') {
      graph = createNetwork(data.earth);
      reset();
    }
    if (!city) return;
    switch (data.type) {
      case 'plan-route':
        self.postMessage({ type: 'route-plan', requestId: data.requestId,
          options: planObservedRoutes(graph, data.from, data.to, data.reports) });
        return;
      case 'view': simulationActive = data.active === true; lastTime = performance.now(); break;
      case 'play':
        if (demo?.act === acts.length - 1) demo = null;
        playing = !playing;
        break;
      case 'speed': speed = [1, 5, 10, 30, 60].includes(data.speed) ? data.speed : speed; break;
      case 'reset': reset(); break;
      case 'demo': beginDemo(); break;
      case 'manual': demo = null; speed = 5; playing = true; break;
      case 'next':
        if (demo?.pauseAt != null) trial();
        else if (demo && demo.act < acts.length - 1) {
          const before = demo.act;
          while (demo.act === before) step();
        }
        break;
      case 'context': context = data.context; break;
      case 'road-capacity': city.setRoadCapacity(data.id, data.ratio); break;
      case 'flood-area': city.setFloodArea(data.bounds); lastScan = -Infinity; break;
      case 'close': lastScan = -Infinity; city.toggleClosure(data.id); break;
      case 'obstruction': city.obstruction = city.obstruction === data.id ? null : data.id; break;
      case 'parameter':
        if (data.name === 'rain') city.setRain(data.value);
        else if (data.name in city.parameters) city.parameters[data.name] = data.value;
        if (data.name === 'closure') city.refreshWater();
        break;
      case 'school':
        if (!city.triggerSchool(data.site)) self.postMessage({ type: 'notice', text: 'A school pickup is already active. Reset to start another.' });
        break;
      case 'accessibility':
        self.postMessage({ type: 'accessibility', requestId: data.requestId, result: inspectAccessibility(city, data.input) });
        break;
      case 'dispatch-nearest': {
        const destination = inspectAccessibility(city, { origin: data.from }).hospitals[0];
        if (!destination || !city.sendAmbulance(data.from, destination.id)) {
          self.postMessage({ type: 'notice', text: 'No dispatch started. Check the active mission and hospital access.' });
        } else self.postMessage({ type: 'notice', text: 'Simulated dispatch to ' + destination.name });
        break;
      }
      case 'dispatch':
        if (!city.sendAmbulance(data.from, data.to)) self.postMessage({ type: 'notice', text: 'Dispatch unavailable. Check the route or the active mission.' });
        break;
      case 'apply': city.apply(data.strategy); break;
      case 'trials': trial(); break;
      default: break;
    }
    publish();
  } catch (error) {
    self.postMessage({ type: 'error', message: error.message });
  }
};

setInterval(() => {
  const now = performance.now();
  const elapsed = Math.min(0.6, (now - lastTime) / 1000);
  lastTime = now;
  if (!city || !simulationActive || !playing) return;
  try {
    if (demo?.pauseAt != null) {
      if (now - demo.pauseAt > 8000) {
        trial();
        publish();
      }
      return;
    }
    credit += elapsed * speed;
    const previous = city.time;
    while (credit >= 4 && playing && demo?.pauseAt == null) {
      credit -= 4;
      step();
    }
    if (previous !== city.time && now - lastPublish > 105) publish();
  } catch (error) {
    playing = false;
    self.postMessage({ type: 'error', message: error.message });
  }
}, 100);
