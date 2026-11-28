let sdk;

function loadMapKit(token) {
  if (sdk) return sdk;
  sdk = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timeout = setTimeout(fail, 12_000);
    function fail() {
      clearTimeout(timeout);
      script.remove();
      delete window.flowAppleReady;
      reject(new Error('Apple Maps did not initialize'));
    }
    window.flowAppleReady = () => {
      clearTimeout(timeout);
      delete window.flowAppleReady;
      resolve(window.mapkit);
    };
    script.onerror = fail;
    script.crossOrigin = 'anonymous';
    script.src = 'https://cdn.apple-mapkit.com/mk/x/mapkit.core.js';
    script.dataset.libraries = 'full-map';
    script.dataset.callback = 'flowAppleReady';
    script.dataset.token = token;
    document.head.append(script);
  }).catch(error => {
    sdk = null;
    throw error;
  });
  return sdk;
}

export async function showAppleMap(container, token, center, span) {
  const kit = await loadMapKit(token);
  if (!container.isConnected) return;
  return new kit.Map(container, {
    region: new kit.CoordinateRegion(
      new kit.Coordinate(center.lat, center.lng), new kit.CoordinateSpan(span, span),
    ),
    showsTraffic: true,
  });
}
