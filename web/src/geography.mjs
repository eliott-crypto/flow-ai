export const METRO_CENTER = [100.629, 13.764];
export const METRO_BOUNDS = [[100.315, 13.48], [100.96, 13.98]];
export const MAP_BOUNDS = [[100.02, 13.19], [101.25, 14.17]];
export const SEED = 240531;

export const zones = [
  [0, 'Asok', 100.5606, 13.7485, 1600, 6],
  [1, 'Old Bangkok', 100.500, 13.756, 1800, 20],
  [2, 'West Bangkok', 100.421, 13.766, 2600, 23],
  [3, 'Bang Khae', 100.398, 13.708, 2200, 25],
  [4, 'Bang Khun Thian', 100.444, 13.650, 2600, 28],
  [5, 'Sathon–Yannawa', 100.536, 13.6995, 1950, 30],
  [6, 'Bang Na', 100.615, 13.670, 2700, 32],
  [7, 'Lat Krabang', 100.754, 13.729, 2750, 34],
  [8, 'East Bangkok', 100.808, 13.833, 2700, 35],
  [9, 'Min Buri', 100.729, 13.813, 2000, 36],
  [10, 'Bang Kapi', 100.642, 13.772, 2200, 39],
  [11, 'Lat Phrao', 100.601, 13.818, 2000, 42],
  [12, 'Don Mueang', 100.589, 13.913, 2500, 46],
  [13, 'Bang Khen', 100.652, 13.876, 2300, 45],
  [14, 'Chatuchak', 100.552, 13.812, 2000, 48],
].map(([id, name, lon, lat, radius, anchor]) => ({ id, name, lon, lat, radius, anchor }));

export const sites = {
  schools: [10, 61, 63, 65],
  hospitals: [8, 17, 52, 53, 54, 55, 56],
  dispatchOrigins: [4, 6, 14, 20, 23, 25, 28, 32, 34, 36, 39, 45, 46, 48],
};

export const cameras = [
  { id: 'asok', name: 'Sukhumvit Road · Soi 19', area: 'Asok', lon: 100.5594, lat: 13.7384,
    provider: 'The Real Samui Webcam', kind: 'Public webcam', video: 'Q71sLS8h9a4', page: 'https://www.youtube.com/watch?v=Q71sLS8h9a4' },
  { id: 'nana', name: 'Sukhumvit Road · Soi 11', area: 'Nana', lon: 100.5562, lat: 13.7421,
    provider: 'The Real Samui Webcam', kind: 'Public webcam', video: 'UemFRPrl1hk', page: 'https://www.youtube.com/watch?v=UemFRPrl1hk' },
  { id: 'vibhavadi', name: 'Vibhavadi Rangsit · Soi 3', area: 'Chatuchak', lon: 100.5603, lat: 13.7969,
    provider: 'The Sunday Running BKK', kind: 'Public webcam', video: '756nk_8aZrc', page: 'https://www.youtube.com/watch?v=756nk_8aZrc' },
  { id: 'phetchaburi', name: 'Phetchaburi Road', area: 'Central Bangkok', lon: 100.5520, lat: 13.7495,
    provider: 'SkylineWebcams', kind: 'Publisher video', page: 'https://www.skylinewebcams.com/en/webcam/thailand/central-thailand/bangkok/petchaburi-road.html' },
  { id: 'doh', name: 'Bangkok highway CCTV', area: 'Bangkok and vicinity', provider: 'Thailand Department of Highways',
    kind: 'CCTV directory', page: 'https://www.highwaytraffic.go.th/DOHMobile/Modules/CCTV2.aspx?group=' + encodeURIComponent('กรุงเทพและปริมณฑล') },
  { id: 'bma', name: 'Bangkok traffic cameras', area: 'Bangkok', provider: 'Bangkok Metropolitan Administration',
    kind: 'Agency directory', page: 'https://traffic.bangkok.go.th/index.html' },
];

export const facility = id => sites.hospitals.includes(id) ? 'Hospital' : 'School';
export const distance = (a, b) => Math.hypot((a.lon - b.lon) * 108000, (a.lat - b.lat) * 111195);
export const featureCollection = features => ({ type: 'FeatureCollection', features });
export const pointFeature = (loc, properties = {}) => ({
  type: 'Feature', properties, geometry: { type: 'Point', coordinates: [loc.lon, loc.lat] },
});
export const lineFeature = (shape, properties) => ({
  type: 'Feature', properties, geometry: { type: 'LineString', coordinates: shape.map(([lat, lon]) => [lon, lat]) },
});
export function polygonFeature(coordinates, properties = {}) {
  return { type: 'Feature', properties, geometry: { type: 'Polygon', coordinates: [coordinates] } };
}

export function floodGeometry(level) {
  if (level <= 0) return featureCollection([]);
  return featureCollection(zones.map(zone => {
    const radius = zone.radius * level;
    const ring = Array.from({ length: 31 }, (_, index) => {
      const a = index / 30 * Math.PI * 2;
      const ripple = 0.92 + 0.08 * Math.cos(3 * a + zone.id);
      return [zone.lon + radius * ripple * Math.cos(a) / 108000, zone.lat + radius * ripple * Math.sin(a) / 111195];
    });
    ring[30] = ring[0];
    return polygonFeature(ring, { zone: zone.id });
  }));
}

export function roadsForMap(extract) {
  const taken = new Map();
  const features = [];
  for (const [id, road] of extract.roads.entries()) {
    const signature = road.way + ':' + Math.min(road.a, road.b) + ':' + Math.max(road.a, road.b);
    const existing = taken.get(signature);
    if (existing) { existing.properties.reverse = id; continue; }
    const feature = lineFeature(road.shape, { id, reverse: -1, rank: road.rank, name: road.name });
    taken.set(signature, feature);
    features.push(feature);
  }
  return featureCollection(features);
}

export function findCamera(loc, catalog = cameras) {
  return catalog.filter(camera => camera.lat !== undefined && (camera.snapshot || !camera.id.startsWith('itic-')))
    .map(camera => ({ camera, meters: distance(loc, camera) }))
    .sort((a, b) => a.meters - b.meters)[0];
}
