let sdk;

export function loadLongdo(key) {
  if (!sdk) sdk = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timeout = setTimeout(fail, 10000);
    function fail() {
      clearTimeout(timeout);
      script.remove();
      reject(new Error('Longdo Map SDK did not load'));
    }
    script.onerror = fail;
    script.onload = () => {
      if (!window.longdo?.Map) return fail();
      clearTimeout(timeout);
      resolve(window.longdo);
    };
    script.src = 'https://api.longdo.com/map/?' + new URLSearchParams({ key });
    document.head.append(script);
  }).catch(error => {
    sdk = null;
    throw error;
  });
  return sdk;
}

export async function mountLongdo(container, key, center, zoom) {
  const longdo = await loadLongdo(key);
  if (!container.isConnected) return;
  const map = new longdo.Map({
    placeholder: container, layer: [longdo.Layers.GRAY_EN, longdo.Layers.TRAFFIC],
    zoom, lastView: false, language: 'en',
  });
  map.location({ lon: center.lng, lat: center.lat });
  map.Overlays.load(longdo.Overlays.events);
  map.Overlays.load(longdo.Overlays.cameras);
}
