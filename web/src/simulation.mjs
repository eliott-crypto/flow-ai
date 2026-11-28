import { distance, SEED, sites, zones } from './geography.mjs';

const STEP = 4;
const speedFactors = { car: 1, motorcycle: 1.09, bus: 0.79, emergency: 1.12 };
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const inside = (point, bounds) => !bounds || (point.lon >= bounds[0] && point.lat >= bounds[1] &&
  point.lon <= bounds[2] && point.lat <= bounds[3]);
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', weekday: 'short',
  hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
const FIXED_START = Date.UTC(2026, 10, 25, 8, 30);

export function demandProfile(epoch) {
  const parts = Object.fromEntries(clock.formatToParts(epoch).map(part => [part.type, part.value]));
  const h = Number(parts.hour) + Number(parts.minute) / 60;
  const peak = (hour, width) => Math.exp(-(((h - hour) / width) ** 2));
  if (parts.weekday === 'Sat' || parts.weekday === 'Sun') return 0.35 + 0.78 * peak(14, 5);
  return 0.33 + 0.36 * peak(13, 5) + 0.79 * peak(8, 1.8) + 0.85 * peak(17.6, 2.2);
}

class Frontier {
  items = [];
  push(node, value, cost) {
    const item = { node, value, cost };
    let index = this.items.length;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (this.items[parent].value <= value) break;
      this.items[index] = this.items[parent];
      index = parent;
    }
    this.items[index] = item;
  }
  pop() {
    const root = this.items[0];
    const last = this.items.pop();
    if (!this.items.length) return root;
    let index = 0;
    while (index * 2 + 1 < this.items.length) {
      let child = index * 2 + 1;
      if (child + 1 < this.items.length && this.items[child + 1].value < this.items[child].value) child++;
      if (this.items[child].value >= last.value) break;
      this.items[index] = this.items[child];
      index = child;
    }
    this.items[index] = last;
    return root;
  }
}

function closestZone(loc) {
  return zones.reduce((best, zone) => distance(loc, zone) < distance(loc, best) ? zone : best);
}

export function createNetwork(extract) {
  const { nodes, source } = extract;
  const outgoing = nodes.map(() => []);
  const incoming = nodes.map(() => []);
  const floodRoads = [];
  const roadsByZone = zones.map(() => []);
  const roads = extract.roads.map((sourceRoad, id) => {
    const shape = sourceRoad.shape;
    const steps = [0];
    for (let i = 1; i < shape.length; i++) {
      steps.push(steps[i - 1] + Math.hypot((shape[i][0] - shape[i - 1][0]) * 111195,
        (shape[i][1] - shape[i - 1][1]) * 108000));
    }
    const length = Math.max(1, steps.at(-1));
    const a = shape.at(-2);
    const b = shape.at(-1);
    const midpoint = { lat: (nodes[sourceRoad.a].lat + nodes[sourceRoad.b].lat) / 2,
      lon: (nodes[sourceRoad.a].lon + nodes[sourceRoad.b].lon) / 2 };
    const zone = closestZone(midpoint);
    const exposure = sourceRoad.bridge ? 0 : clamp(1.10 - distance(midpoint, zone) / zone.radius, 0, 1);
    const capacity = clamp(Math.ceil(length / 23) * sourceRoad.lanes, 4, 35);
    outgoing[sourceRoad.a].push(id);
    incoming[sourceRoad.b].push(id);
    roadsByZone[zone.id].push(id);
    if (exposure > 0) floodRoads.push(id);
    return { ...sourceRoad, id, length, steps, midpoint, zone: zone.id, exposure, capacity,
      axis: Number(Math.abs(a[0] - b[0]) > Math.abs(a[1] - b[1])), freeSpeed: sourceRoad.kph / 3.6 };
  });
  const signals = nodes.flatMap((node, id) => node.signal ? [id] : []);
  const anchors = Array.from({ length: 52 }, (_, id) => id).concat([57, 58, 59, 60]);
  const nearby = nodes.slice(0, 67).map((node, id) => anchors.filter(other => other !== id)
    .map(other => [other, distance(node, nodes[other])])
    .filter(([, meters]) => meters >= 180)
    .sort((a, b) => a[1] - b[1]).slice(0, 8).map(item => item[0]));
  const regionalSeed = roadsByZone.map(ids => ids.map(id => roads[id])
    .filter(road => road.rank <= 2 && road.length > 110 && road.length < 1500)
    .sort((a, b) => Number(nodes[b.b].signal) - Number(nodes[a.b].signal) || a.id - b.id)
    .slice(0, 85));
  const schoolOrigins = new Map();
  for (const school of sites.schools) {
    const seen = new Set([school, school + 1]);
    const frontier = [[school, 0]];
    const origins = [];
    for (let index = 0; index < frontier.length && origins.length < 25; index++) {
      const [node, depth] = frontier[index];
      if (depth >= 14) continue;
      for (const roadID of incoming[node]) {
        const next = roads[roadID].a;
        if (seen.has(next)) continue;
        seen.add(next);
        frontier.push([next, depth + 1]);
        const meters = distance(nodes[school], nodes[next]);
        if (meters >= 100 && meters <= 980) origins.push(next);
      }
    }
    schoolOrigins.set(school, origins.length > 0 ? origins : nearby[school]);
  }
  return { nodes, roads, outgoing, incoming, signals, floodRoads, roadsByZone, anchors, nearby, regionalSeed, source, schoolOrigins,
    routeCache: new Map() };
}

function route(network, city, from, to, kind = 'car', priority = false, variation = 0, background = false, penalties) {
  if (!network.nodes[from] || !network.nodes[to]) return null;
  if (from === to) return [];
  const destination = network.nodes[to];
  const costs = new Float64Array(network.nodes.length).fill(Infinity);
  const parents = new Int32Array(network.nodes.length).fill(-1);
  const heap = new Frontier();
  costs[from] = 0;
  heap.push(from, 0, 0);
  while (heap.items.length) {
    const { node, cost } = heap.pop();
    if (cost !== costs[node]) continue;
    if (node === to) {
      const path = [];
      for (let cursor = to; cursor !== from;) {
        const id = parents[cursor];
        path.push(id);
        cursor = network.roads[id].a;
      }
      return path.reverse();
    }
    for (const id of network.outgoing[node]) {
      const road = network.roads[id];
      if (city?.closed[id] || (kind === 'motorcycle' && !road.motorcycle)) continue;
      const weight = background
        ? road.length / road.freeSpeed + (network.nodes[road.b].signal ? 18 : 0) + (variation ? (id * 23 % 9) * 0.5 : 0)
        : roadTravelCost(network, city, road, kind, priority, variation);
      const candidate = cost + weight + (penalties?.[id] ?? 0);
      if (candidate >= costs[road.b]) continue;
      costs[road.b] = candidate;
      parents[road.b] = id;
      heap.push(road.b, candidate + distance(network.nodes[road.b], destination) / 33, candidate);
    }
  }
  return null;
}

const routeReportTypes = new Set(['accident', 'roadclosed', 'diversion', 'construction', 'trafficjam', 'flood']);

function nearRoad(point, road, radius) {
  if (distance(point, road.midpoint) > radius + road.length) return false;
  for (let index = 1; index < road.shape.length; index++) {
    const [aLat, aLon] = road.shape[index - 1];
    const [bLat, bLon] = road.shape[index];
    const x = (aLon - point.lon) * 108000;
    const y = (aLat - point.lat) * 111195;
    const dx = (bLon - aLon) * 108000;
    const dy = (bLat - aLat) * 111195;
    const lengthSquared = dx * dx + dy * dy;
    const fraction = lengthSquared ? clamp(-(x * dx + y * dy) / lengthSquared, 0, 1) : 0;
    if (Math.hypot(x + dx * fraction, y + dy * fraction) <= radius) return true;
  }
  return false;
}

export function planObservedRoutes(network, from, to, reports, now = Date.now()) {
  const baseline = route(network, null, from, to);
  if (!baseline?.length) return [];
  const current = reports.filter(report => report.start <= now && report.end > now && routeReportTypes.has(report.category));
  const radius = 120;
  const roadReports = new Map();
  const penalties = new Float64Array(network.roads.length);
  for (const road of network.roads) {
    const matched = current.filter(report => nearRoad(report, road, radius));
    if (!matched.length) continue;
    roadReports.set(road.id, matched);
    penalties[road.id] = matched.some(report => report.category === 'roadclosed') ? 300 : 90;
  }
  const describe = (id, path) => {
    const matches = new Map(path.flatMap(link => roadReports.get(link) ?? []).map(item => [item.id, item]));
    return { id, path, reports: [...matches.values()],
      meters: path.reduce((sum, link) => sum + network.roads[link].length, 0),
      seconds: path.reduce((sum, link) => sum + roadTravelCost(network, null, network.roads[link], 'car', false), 0) };
  };
  const direct = describe('direct', baseline);
  if (!direct.reports.length) return [direct];
  const alternate = route(network, null, from, to, 'car', false, 0, false, penalties);
  if (!alternate?.length) return [direct];
  const detour = describe('detour', alternate);
  const closures = option => option.reports.filter(item => item.category === 'roadclosed').length;
  return closures(detour) < closures(direct) || (closures(detour) === closures(direct) && detour.reports.length < direct.reports.length)
    ? [direct, detour] : [direct];
}

function roadTravelCost(network, city, road, kind, priority, variation = 0) {
  const id = road.id;
  const demand = city ? city.occupancy[id] / city.admissionLimit(road) : 0;
  const velocity = road.freeSpeed * speedFactors[kind] * (1 - 0.64 * clamp(demand, 0, 1));
  const delay = city ? city.queue[id] * (priority ? 1.0 : 2.9) + city.wet[id] * 25 : 0;
  const signal = network.nodes[road.b].signal ? (priority ? 7 : 21) : 0;
  const redistribution = city?.strategy.distribute && kind !== 'emergency' ? ((id * 31 + variation * 13) % 11) * 0.55 : 0;
  return road.length / Math.max(1, velocity) + delay + signal + redistribution;
}

function locationAt(road, progress) {
  progress = clamp(progress, 0, road.length);
  for (let index = 1; index < road.steps.length; index++) {
    if (road.steps[index] < progress) continue;
    const a = road.shape[index - 1];
    const b = road.shape[index];
    const ratio = (progress - road.steps[index - 1]) / Math.max(0.000001, road.steps[index] - road.steps[index - 1]);
    return [a[1] + (b[1] - a[1]) * ratio, a[0] + (b[0] - a[0]) * ratio];
  }
  const point = road.shape.at(-1);
  return [point[1], point[0]];
}

export class Simulation {
  constructor(network, { seed = SEED, populate = true, epoch = FIXED_START } = {}) {
    this.network = network;
    this.seed = seed;
    this.rng = seed >>> 0;
    this.time = 0;
    this.epoch = epoch;
    this.demandPeriod = null;
    this.demandFactor = 1;
    this.roadCapacity = new Map();
    this.floodBounds = null;
    this.floodRoadIDs = new Set();
    this.expired = 0;
    this.vehicles = [];
    this.pending = [];
    this.hasState = new Set();
    this.parameters = { demand: 1, motorcycle: 0.34, capacity: 1, cycle: 64, rain: 0, closure: 0.61, visibility: 1, schoolSize: 220 };
    this.strategy = {};
    this.completed = 0;
    this.departed = 0;
    this.travel = 0;
    this.delay = 0;
    this.exposure = 0;
    this.schoolArrivals = 0;
    this.schoolWait = 0;
    this.completedAt = [];
    this.serial = 1;
    this.credit = 0;
    this.rainAt = null;
    this.school = null;
    this.dispatch = null;
    this.manualClosures = new Set();
    this.obstruction = null;
    this.floodLevel = 0;
    this.topology = "dry";
    const count = network.roads.length;
    this.occupancy = new Uint16Array(count);
    this.queue = new Uint16Array(count);
    this.motorcycles = new Uint16Array(count);
    this.risk = new Uint8Array(count);
    this.wet = new Float32Array(count);
    this.closed = new Uint8Array(count);
    this.signalPhase = new Int8Array(network.nodes.length).fill(0);
    this.signalAge = new Uint16Array(network.nodes.length).fill(12);
    this.signalClearance = new Int8Array(network.nodes.length);
    this.signalTarget = new Int8Array(network.nodes.length);
    if (populate) { this.populate(); this.exposure = 0; }
  }

  random() {
    this.rng = (Math.imul(this.rng, 1664525) + 1013904223) >>> 0;
    return this.rng / 4294967296;
  }

  pick(list) {
    return list[Math.floor(this.random() * list.length)];
  }

  populate() {
    for (const group of this.network.regionalSeed) {
      for (const [i, road] of group.entries()) {
        if (i > 34 && i % 3) continue;
        const approachesSignal = this.network.nodes[road.b].signal;
        const count = Math.min(road.capacity - 1, approachesSignal ? (i % 9 === 0 ? 12 : 5) : 2);
        for (let slot = 0; slot < count; slot++) {
          const kind = this.random() < 0.36 && road.motorcycle ? 'motorcycle' : 'car';
          this.addVehicle({ kind, from: road.a, to: road.b, path: [road.id],
            progress: road.length * (0.23 + (slot + 1) / (count + 1) * 0.7) });
        }
      }
    }
    this.refreshRisk();
  }

  addVehicle({ kind, from, to, path, progress = 0, school = false, id = this.serial++ }) {
    const first = path[0];
    const item = { id, kind, from, to, path, leg: 0, progress, school, born: this.time, delay: 0, attempted: this.topology };
    this.departed++;
    if (first !== undefined && !this.closed[first] && this.occupancy[first] < this.admissionLimit(this.network.roads[first])) {
      this.vehicles.push(item);
      this.occupancy[first]++;
      this.hasState.add(first);
    } else {
      this.pending.push(item);
    }
    return item;
  }

  admissionLimit(road) {
    const obstruction = this.obstruction === road.id && !this.strategy.clear ? 0.48 : 1;
    return Math.max(2, Math.floor(road.capacity * (this.roadCapacity.get(road.id) ?? 1) * this.parameters.capacity * obstruction * (1 - this.wet[road.id] * 0.53)));
  }

  route(from, to, kind = 'car', priority = false, variation = 0) {
    return route(this.network, this, from, to, kind, priority, variation);
  }

  backgroundRoute(from, to, kind) {
    const network = this.network;
    const unit = kind === 'motorcycle' ? 'motorcycle' : 'car';
    const variant = Number(Boolean(this.strategy.distribute));
    const key = this.topology + '/' + from + '/' + to + '/' + unit + '/' + variant;
    if (network.routeCache.has(key)) return network.routeCache.get(key);
    const path = route(network, this, from, to, unit, false, variant, true) ?? [];
    if (network.routeCache.size > 11_000) network.routeCache.delete(network.routeCache.keys().next().value);
    network.routeCache.set(key, path);
    return path;
  }

  refreshTopology() {
    let a = 2166136261, b = 17, count = 0;
    for (let id = 0; id < this.closed.length; id++) {
      if (!this.closed[id]) continue;
      a = Math.imul(a ^ id, 16777619);
      b = (Math.imul(b, 33) + id) | 0;
      count++;
    }
    this.topology = count ? a + ':' + b + ':' + count : 'dry';
  }

  estimateRoute(path, kind = 'car', priority = false) {
    return path.reduce((sum, id) => sum + roadTravelCost(this.network, this, this.network.roads[id], kind, priority), 0);
  }

  setRain(value) {
    const intensity = clamp(value, 0, 1);
    if (intensity > 0 && this.rainAt === null) this.rainAt = this.time;
    this.parameters.rain = intensity;
    if (!intensity) this.rainAt = null;
    this.refreshWater();
  }

  setRoadCapacity(id, ratio) {
    if (!this.network.roads[id] || !Number.isFinite(ratio)) return;
    if (ratio === 1) this.roadCapacity.delete(id);
    else this.roadCapacity.set(id, clamp(ratio, 0.25, 2));
  }

  setFloodArea(bounds) {
    if (bounds !== null && (!Array.isArray(bounds) || bounds.length !== 4 || !bounds.every(Number.isFinite))) return;
    this.floodBounds = bounds;
    const previous = this.floodRoadIDs;
    this.floodRoadIDs = new Set(bounds ? this.network.roads.filter(road => !road.bridge && inside(road.midpoint, bounds)).map(road => road.id) : []);
    this.refreshWater(previous);
    this.repairDispatch();
  }

  refreshWater(previous = []) {
    const elapsed = this.rainAt === null ? 0 : clamp((this.time - this.rainAt) / 112, 0, 1);
    this.floodLevel = this.parameters.rain * (0.19 + elapsed * 0.81);
    let changed = false;
    const update = new Set([...this.network.floodRoads, ...this.floodRoadIDs, ...previous]);
    for (const id of update) {
      const exposure = this.network.roads[id].exposure * this.floodLevel;
      this.wet[id] = Math.max(exposure, this.floodRoadIDs.has(id) ? 0.93 : 0);
      const closed = Number(this.manualClosures.has(id) || this.wet[id] >= this.parameters.closure);
      if (this.closed[id] !== closed) changed = true;
      this.closed[id] = closed;
    }
    if (changed) this.refreshTopology();
  }

  toggleClosure(id) {
    if (!this.network.roads[id]) return;
    if (this.manualClosures.has(id)) this.manualClosures.delete(id);
    else this.manualClosures.add(id);
    this.closed[id] = Number(this.manualClosures.has(id) || this.wet[id] >= this.parameters.closure);
    this.refreshTopology();
    this.repairDispatch();
  }

  triggerSchool(site = sites.schools[0], secondWave = false) {
    if (this.school || !sites.schools.includes(site)) return false;
    const near = this.network.schoolOrigins.get(site);
    const entries = Array.from({ length: Math.round(this.parameters.schoolSize) }, (_, n) => {
      const wave = secondWave && n >= this.parameters.schoolSize / 2 ? 440 : 0;
      return { n, origin: near[n % Math.min(near.length, 9)], released: false, base: this.time + wave + 8 + n * 37 % 125,
        stagger: this.time + wave + 8 + n % 6 * 54 + n * 13 % 38 };
    });
    this.school = { site, entries, start: this.time, next: [0, 0] };
    return true;
  }

  sendAmbulance(from, to) {
    if ((this.dispatch && this.dispatch.arrived === null) || from === to) return false;
    const path = this.route(from, to, 'emergency', this.strategy.priority);
    if (!path?.length) return false;
    const normal = this.route(from, to, 'emergency', false) ?? path;
    const estimate = normal.reduce((sum, id) => sum + roadTravelCost(this.network, this, this.network.roads[id], 'emergency', false), 0);
    const car = this.addVehicle({ kind: 'emergency', from, to, path });
    this.dispatch = { id: car.id, from, to, sent: this.time, arrived: null,
      estimate, baseline: normal, reroutes: 0, priorityCrossings: 0 };
    return true;
  }

  apply(plan) {
    this.strategy = { ...this.strategy, ...plan };
    this.repairDispatch(true);
  }

  repairDispatch(force = false) {
    if (!this.dispatch || this.dispatch.arrived !== null) return;
    const vehicle = this.vehicles.find(item => item.id === this.dispatch.id);
    if (!vehicle) return;
    const forward = vehicle.path.slice(vehicle.leg + 1);
    if (!force && (!forward.some(id => this.closed[id]) || vehicle.routeAttempt === this.topology)) return;
    vehicle.routeAttempt = this.topology;
    const id = vehicle.path[vehicle.leg];
    const alternative = this.route(this.network.roads[id].b, vehicle.to, 'emergency', this.strategy.priority);
    if (!alternative) return;
    if (alternative.join() !== forward.join()) this.dispatch.reroutes++;
    vehicle.path = [id, ...alternative];
    vehicle.leg = 0;
  }

  generate() {
    const now = this.epoch + this.time * 1000;
    const period = Math.floor(now / 60000);
    if (this.demandPeriod !== period) {
      this.demandPeriod = period;
      this.demandFactor = demandProfile(now);
    }
    this.credit += 3.8 * this.parameters.demand * this.demandFactor * STEP;
    while (this.credit >= 1) {
      this.credit--;
      const from = this.pick(this.network.anchors);
      const to = this.pick(this.network.nearby[from]);
      const draw = this.random();
      const kind = draw < this.parameters.motorcycle ? 'motorcycle' : draw > 0.94 ? 'bus' : 'car';
      const path = this.backgroundRoute(from, to, kind);
      if (to !== undefined) this.addVehicle({ kind, from, to, path });
    }
    for (const entry of this.school?.entries ?? []) {
      const time = this.strategy.stagger ? entry.stagger : entry.base;
      if (entry.released || time > this.time) continue;
      entry.released = true;
      const to = this.school.site + Number(this.strategy.annex && entry.n % 3 === 0);
      const path = this.backgroundRoute(entry.origin, to, "car");
      this.addVehicle({ kind: 'car', from: entry.origin, to, path, school: true });
    }
  }

  updateSignals() {
    let priorityNode;
    let priorityAxis;
    if (this.strategy.priority && this.dispatch?.arrived === null) {
      const car = this.vehicles.find(item => item.id === this.dispatch.id);
      const road = car && this.network.roads[car.path[car.leg]];
      if (road && road.length - car.progress < 135) {
        priorityNode = road.b;
        priorityAxis = road.axis;
      }
    }
    for (const node of this.network.signals) {
      if (this.signalClearance[node] > 0) {
        this.signalClearance[node] -= STEP;
        if (this.signalClearance[node] <= 0) {
          this.signalPhase[node] = this.signalTarget[node];
          this.signalAge[node] = 0;
        }
        continue;
      }
      const cycle = this.parameters.cycle;
      let split = cycle / 2;
      if (this.strategy.adaptive) {
        const queue = [0, 0];
        for (const road of this.network.incoming[node]) {
          queue[this.network.roads[road].axis] += this.queue[road] * 2 + this.occupancy[road];
        }
        split = clamp(split + (queue[0] - queue[1]) / 2, 12, cycle - 12);
      }
      const phase = node === priorityNode ? priorityAxis : Number((this.time + node * (this.strategy.coordinate ? 3 : 13)) % cycle >= split);
      if (phase !== this.signalPhase[node] && this.signalAge[node] >= 12) {
        this.signalClearance[node] = 4;
        this.signalPhase[node] = -1;
        this.signalTarget[node] = phase;
      } else {
        this.signalAge[node] = Math.min(900, this.signalAge[node] + STEP);
      }
    }
    return priorityNode;
  }

  step() {
    this.time += STEP;
    if (this.rainAt !== null && this.time <= this.rainAt + 116) this.refreshWater();
    this.repairDispatch();
    this.generate();
    const priorityNode = this.updateSignals();
    const groups = new Map();
    for (const car of this.vehicles) {
      const id = car.path[car.leg];
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(car);
    }
    const vehicles = [];
    for (const id of this.hasState) this.queue[id] = 0;
    for (const [id, cars] of groups) {
      const road = this.network.roads[id];
      const load = this.occupancy[id] / this.admissionLimit(road);
      let crossings = 0;
      let leader = road.length + 10;
      cars.sort((a, b) => b.progress - a.progress || a.id - b.id);
      for (const car of cars) {
        const freeSpeed = road.freeSpeed * speedFactors[car.kind];
        const calmSpeed = this.strategy.calm && this.risk[id] >= 30 ? Math.min(freeSpeed, 9) : freeSpeed;
        const speed = this.closed[id] ? 2 : calmSpeed * (1 - 0.73 * clamp(load, 0, 1)) * (1 - this.wet[id] * 0.48);
        const progress = Math.max(car.progress, Math.min(road.length, leader - (car.kind === 'motorcycle' ? 2 : 5) / road.lanes, car.progress + speed * STEP));
        const delay = Math.max(0, STEP - (progress - car.progress) / freeSpeed);
        this.delay += delay;
        car.delay += delay;
        car.progress = progress;
        const clear = crossings < road.lanes && (!this.network.nodes[road.b].signal || this.signalPhase[road.b] === road.axis);
        if (clear && progress >= road.length - 0.01) {
          if (road.b === car.to) {
            const curb = Number(car.school && this.school.site !== car.to);
            if (!car.school || this.school.next[curb] <= this.time) {
              this.completed++;
              this.completedAt.push(this.time);
              this.travel += this.time - car.born;
              this.occupancy[id]--;
              crossings++;
              if (car.school) {
                this.schoolArrivals++;
                this.school.next[curb] = this.time + (curb ? 12 : 8);
              }
              if (car.kind === 'emergency') this.dispatch.arrived = this.time;
              continue;
            }
          } else {
            let next = car.path[car.leg + 1];
            if ((next === undefined || this.closed[next]) && car.routeAttempt !== this.topology) {
              car.routeAttempt = this.topology;
              const detour = car.kind === 'emergency'
                ? this.route(road.b, car.to, car.kind, this.strategy.priority)
                : this.backgroundRoute(road.b, car.to, car.kind);
              if (detour?.length) {
                car.path = [id, ...detour];
                car.leg = 0;
                next = detour[0];
                if (car.kind === 'emergency') this.dispatch.reroutes++;
              }
            }
            if (next !== undefined && !this.closed[next] && this.occupancy[next] < this.admissionLimit(this.network.roads[next])) {
              this.occupancy[id]--;
              this.occupancy[next]++;
              this.hasState.add(next);
              car.leg++;
              car.progress = 0;
              crossings++;
              if (car.kind === 'emergency' && road.b === priorityNode && this.network.nodes[road.b].signal) this.dispatch.priorityCrossings++;
              vehicles.push(car);
              continue;
            }
          }
        }
        if (car.school && road.b === car.to && road.length - progress < 35) this.schoolWait += STEP;
        if (road.length - progress < 120 && delay >= STEP * 0.52) this.queue[id]++;
        leader = progress;
        vehicles.push(car);
      }
    }
    this.vehicles = vehicles;
    this.releasePending();
    this.refreshRisk();
    this.completedAt = this.completedAt.filter(time => time > this.time - 60);
  }

  releasePending() {
    const waiting = [];
    for (const car of this.pending) {
      if (car.kind !== 'emergency' && this.time - car.born >= 1800) {
        this.expired++;
        continue;
      }
      if (car.attempted !== this.topology && (!car.path.length || this.closed[car.path[0]])) {
        car.attempted = this.topology;
        car.path = car.kind === 'emergency' ? (this.route(car.from, car.to, car.kind, this.strategy.priority) ?? [])
          : this.backgroundRoute(car.from, car.to, car.kind);
      }
      const first = car.path[0];
      if (first !== undefined && !this.closed[first] && this.occupancy[first] < this.admissionLimit(this.network.roads[first])) {
        this.vehicles.push(car);
        this.occupancy[first]++;
        this.hasState.add(first);
      } else {
        this.delay += STEP;
        car.delay += STEP;
        waiting.push(car);
      }
    }
    this.pending = waiting;
  }

  refreshRisk() {
    for (const id of this.hasState) this.motorcycles[id] = 0;
    for (const car of this.vehicles) if (car.kind === 'motorcycle') this.motorcycles[car.path[car.leg]]++;
    for (const id of this.hasState) {
      if (!this.occupancy[id]) {
        this.risk[id] = 0;
        this.hasState.delete(id);
        continue;
      }
      const road = this.network.roads[id];
      const opposing = this.network.incoming[road.b].reduce((sum, other) =>
        sum + (this.network.roads[other].axis === road.axis ? 0 : this.queue[other]), 0);
      const mixed = this.motorcycles[id] && this.motorcycles[id] < this.occupancy[id];
      const index = clamp(this.motorcycles[id] * 4, 0, 25) + (mixed ? 13 : 0)
        + clamp((this.queue[id] + opposing) * 2.5, 0, 24) + clamp(this.occupancy[id] / this.admissionLimit(road) * 14, 0, 14)
        + this.wet[id] * 12 + (1 - this.parameters.visibility) * 12;
      this.risk[id] = Math.round(this.strategy.calm && this.risk[id] >= 30 ? index * 0.83 : index);
      this.exposure += this.risk[id] / 100 * this.motorcycles[id] * STEP / 60;
    }
  }

  metrics() {
    let queue = 0;
    for (const id of this.hasState) queue += this.queue[id];
    return { time: this.time, active: this.vehicles.length, pending: this.pending.length, completed: this.completed,
      departed: this.departed, meanDelay: this.delay / Math.max(1, this.departed), delay: this.delay,
      expired: this.expired, meanTravel: this.travel / Math.max(1, this.completed), queue, exposure: this.exposure,
      open: this.network.roads.length - this.closed.reduce((total, closed) => total + closed, 0), throughput: this.completedAt.length,
      schoolArrivals: this.schoolArrivals, schoolWait: this.schoolWait,
      missionSeconds: this.dispatch?.arrived != null ? this.dispatch.arrived - this.dispatch.sent : null };
  }

  roadState(id) {
    const road = this.network.roads[id];
    if (!road) return null;
    return { id, name: road.name, osmWay: road.way, zone: zones[road.zone].name, length: Math.round(road.length),
      rank: road.rank, lanes: road.lanes, freeSpeed: road.kph, vehicles: this.occupancy[id], queue: this.queue[id],
      motorcycles: this.motorcycles[id], risk: this.risk[id], wet: this.wet[id], closed: Boolean(this.closed[id]),
      manual: this.manualClosures.has(id), occupancy: this.occupancy[id] / this.admissionLimit(road),
      modeledSpeed: road.kph * (1 - 0.73 * clamp(this.occupancy[id] / this.admissionLimit(road), 0, 1)) * (1 - this.wet[id] * 0.48),
      obstruction: this.obstruction === id && !this.strategy.clear, point: road.midpoint, from: road.a, to: road.b,
      capacity: this.admissionLimit(road), capacityFactor: this.roadCapacity.get(id) ?? 1,
      drawnFlood: this.floodRoadIDs.has(id),
      signal: this.network.nodes[road.b].signal ? { phase: this.signalPhase[road.b], approach: road.axis,
        queued: this.network.incoming[road.b].reduce((sum, edge) => sum + this.queue[edge], 0) } : null };
  }

  districts(bounds) {
    const reports = zones.map(zone => ({ ...zone, links: 0, occupied: 0, queued: 0, busy: 0, closed: 0, wet: 0,
      motorcycles: 0, peakRisk: 0, worst: -1, floodRoad: -1, score: 0 }));
    for (const road of this.network.roads) {
      if (bounds && (road.midpoint.lon < bounds[0] || road.midpoint.lat < bounds[1] ||
        road.midpoint.lon > bounds[2] || road.midpoint.lat > bounds[3])) continue;
      const report = reports[road.zone];
      const id = road.id;
      report.links++;
      report.occupied += this.occupancy[id];
      report.queued += this.queue[id];
      report.motorcycles += this.motorcycles[id];
      report.peakRisk = Math.max(report.peakRisk, this.risk[id]);
      if (this.closed[id]) { report.closed++; report.floodRoad = id; }
      if (this.wet[id] > 0.20) report.wet++;
      if (this.occupancy[id] / this.admissionLimit(road) >= 0.55 || this.queue[id] >= 3) report.busy++;
      if ((this.occupancy[id] || this.closed[id]) && (report.worst < 0 || this.roadPressure(id) > this.roadPressure(report.worst))) report.worst = id;
    }
    for (const report of reports) {
      const count = Math.max(1, report.links);
      report.components = {
        queue: Math.min(38, Math.round(report.queued / count * 400)),
        congestion: Math.min(22, Math.round(report.busy / count * 630)),
        access: Math.min(24, Math.round(report.closed / count * 900)),
        safety: Math.round(report.peakRisk * 0.16),
      };
      report.score = Object.values(report.components).reduce((sum, value) => sum + value, 0);
      if (report.worst >= 0) report.road = this.roadState(report.worst);
    }
    return reports.filter(report => report.links > 0).sort((a, b) => b.score - a.score || a.id - b.id);
  }

  roadPressure(id) {
    return this.queue[id] * 4 + this.occupancy[id] + this.risk[id] / 12 + this.closed[id] * 25;
  }

  snapshot({ bounds, selectedRoad, details = false, viewport } = {}) {
    const reports = this.districts(bounds);
    const roadIDs = new Set(this.hasState);
    for (const id of this.network.floodRoads) if (this.wet[id] > 0.23) roadIDs.add(id);
    for (const id of this.manualClosures) roadIDs.add(id);
    for (const id of this.floodRoadIDs) roadIDs.add(id);
    if (this.obstruction !== null) roadIDs.add(this.obstruction);
    const roadStates = [...roadIDs].map(id => {
      const road = this.network.roads[id];
      return { id, load: this.occupancy[id] / this.admissionLimit(road), queue: this.queue[id],
        risk: this.risk[id], wet: this.wet[id], closed: Boolean(this.closed[id]), obstruction: this.obstruction === id && !this.strategy.clear };
    });
    const ambulance = this.vehicles.find(car => car.id === this.dispatch?.id);
    const remaining = ambulance?.path.slice(ambulance.leg) ?? [];
    const firstRoad = this.network.roads[remaining[0]];
    const length = remaining.reduce((sum, id) => sum + this.network.roads[id].length, 0);
    const emergency = this.dispatch && {
      ...this.dispatch, current: remaining, position: null,
      distanceLeft: firstRoad ? Math.round(length - ambulance.progress) : null,
      eta: firstRoad && remaining.every(id => !this.closed[id])
        ? this.estimateRoute(remaining, 'emergency', this.strategy.priority) - ambulance.progress / firstRoad.freeSpeed
        : null,
    };
    const positions = [];
    for (const car of this.vehicles) {
      if (car.kind !== 'emergency' && (!details || positions.length > 1100)) continue;
      const id = car.path[car.leg];
      const road = this.network.roads[id];
      const point = locationAt(road, car.progress);
      if (car.kind !== 'emergency' && !inside({ lon: point[0], lat: point[1] }, viewport)) continue;
      if (car.kind === 'emergency' && emergency) emergency.position = point;
      positions.push({ kind: car.kind, point, id: car.id, edge: id, progress: car.progress, length: road.length });
    }
    const school = this.school && { site: this.school.site, total: this.school.entries.length,
      released: this.school.entries.filter(entry => entry.released).length, arrived: this.schoolArrivals };
    return { metrics: this.metrics(), reports, roadStates, positions, school, emergency, flood: this.floodLevel,
      epoch: this.epoch, demandFactor: this.demandFactor, floodBounds: this.floodBounds,
      selectedRoad: this.roadState(selectedRoad), parameters: this.parameters, strategy: this.strategy };
  }

  fork() {
    const copy = new Simulation(this.network, { seed: this.seed, populate: false });
    const { network, ...state } = this;
    Object.assign(copy, structuredClone(state));
    return copy;
  }
}

function reachability(sim, anchors) {
  if (!sim.closed.some(Boolean)) return anchors.length * (anchors.length - 1);
  const seen = new Int16Array(sim.network.nodes.length).fill(-1);
  let reachable = 0;
  for (const [index, start] of anchors.entries()) {
    const stack = [start];
    seen[start] = index;
    while (stack.length) {
      for (const road of sim.network.outgoing[stack.pop()]) {
        const next = sim.network.roads[road].b;
        if (sim.closed[road] || seen[next] === index) continue;
        seen[next] = index;
        stack.push(next);
      }
    }
    reachable += anchors.filter(node => node !== start && seen[node] === index).length;
  }
  return reachable;
}

export function compareStrategies(source, horizon = 360) {
  const plans = [
    ['Current operations', {}],
    ['Coordinated signals', { adaptive: true, coordinate: true, clear: true }],
    ['Priority routing', { priority: true, distribute: true }],
    ['Pickup management', { adaptive: true, stagger: true, annex: true }],
    ['Coordinated FLOW', { adaptive: true, coordinate: true, clear: true, priority: true, distribute: true, stagger: true, annex: true, calm: true }],
  ];
  const origins = zones.map(zone => zone.anchor);
  const first = source.metrics();
  const initialPickups = source.school?.entries.filter(entry => !entry.released).length ?? 0;
  const outcomes = plans.map(([name, strategy]) => {
    const sim = source.fork();
    sim.apply(strategy);
    let totalQueue = 0;
    for (let elapsed = 0; elapsed < horizon; elapsed += STEP) {
      sim.step();
      for (const id of sim.hasState) totalQueue += sim.queue[id] * STEP;
    }
    const end = sim.metrics();
    const released = (sim.school?.entries.filter(entry => entry.released).length ?? 0) -
      (source.school?.entries.filter(entry => entry.released).length ?? 0);
    const cohort = first.active + first.pending + end.departed - first.departed - released + initialPickups;
    const completed = end.completed - first.completed;
    const delay = end.delay - first.delay;
    const exposure = end.exposure - first.exposure;
    const loss = delay / Math.max(cohort, 1);
    const reachable = reachability(sim, origins);
    const journey = source.dispatch?.arrived === null ? end.missionSeconds : null;
    const missionCost = source.dispatch?.arrived === null ? journey ?? horizon * 2 : 0;
    const meanQueue = totalQueue / horizon;
    const score = loss * 1.5 + exposure * 0.12 + meanQueue * 0.32 + missionCost * 0.8
      + (1 - completed / Math.max(cohort, 1)) * 160 + (origins.length * (origins.length - 1) - reachable) * 4;
    return { name, strategy, completed, cohort, delay, loss, exposure, queue: meanQueue, reachable, journey, score };
  });
  const baseline = outcomes[0];
  for (const outcome of outcomes) {
    outcome.eligible = outcome.reachable >= baseline.reachable &&
      (baseline.journey === null || (outcome.journey !== null && outcome.journey <= baseline.journey + 12));
  }
  const best = outcomes.filter(outcome => outcome.eligible).reduce((a, b) => a.score <= b.score ? a : b);
  return { seed: source.seed, start: source.time, horizon, baseline, best, outcomes };
}
