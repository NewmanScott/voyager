import { framePoints, isBehindGlobe } from './framing';

describe('framePoints: one camera view that shows every point, such as the Route and the Viewer Location (#26)', () => {
  it('aims between the points and raises the camera until both fit', () => {
    const view = framePoints([{ lat: 0, lng: 0 }, { lat: 0, lng: 60 }], 1);

    expect(view.lat).toBeCloseTo(0, 6);
    expect(view.lng).toBeCloseTo(30, 6);
    // 30° either side, seen within 15° of the camera's axis: (1 + a) = cos 30° + sin 30° / tan 15° = 1 + √3.
    expect(view.altitude).toBeCloseTo(Math.sqrt(3), 3);
  });

  it('never lowers the camera: points already in view stay as wide as the Viewer left them', () => {
    const view = framePoints([{ lat: 0, lng: 0 }, { lat: 0, lng: 2 }], 2.5);

    expect(view.lat).toBeCloseTo(0, 6);
    expect(view.lng).toBeCloseTo(1, 6);
    expect(view.altitude).toBe(2.5);
  });

  it('aims across the antimeridian, not the long way round', () => {
    const view = framePoints([{ lat: 10, lng: 170 }, { lat: 10, lng: -170 }], 1);

    expect(Math.abs(view.lng)).toBeCloseTo(180, 6);
    expect(view.lat).toBeCloseTo(10.15, 2);
  });

  it('goes no higher than the zoom allows, even for points on opposite sides of the Earth', () => {
    expect(framePoints([{ lat: 0, lng: 0 }, { lat: 0, lng: 180 }], 1).altitude).toBe(5);
    expect(framePoints([{ lat: 0, lng: -50 }, { lat: 0, lng: 130 }, { lat: 10, lng: 40 }], 1).altitude).toBe(5);
  });
});

describe('isBehindGlobe: whether the globe hides a point from the camera, as globe.gl hides its elements (#77)', () => {
  // A camera 2 radii above (0°, 0°) is 3 radii from the centre: it sees the surface to acos(1/3) ≈ 70.5° away.
  const camera = { lat: 0, lng: 0, altitude: 2 };

  it('shows a point facing the camera, and one on the near side of the horizon', () => {
    expect(isBehindGlobe({ lat: 0, lng: 0, altitude: 0 }, camera)).toBe(false);
    expect(isBehindGlobe({ lat: 0, lng: 65, altitude: 0 }, camera)).toBe(false);
  });

  it('hides a point past the horizon, and one on the far side', () => {
    expect(isBehindGlobe({ lat: 0, lng: 75, altitude: 0 }, camera)).toBe(true);
    expect(isBehindGlobe({ lat: 10, lng: 180, altitude: 0 }, camera)).toBe(true);
  });

  it('shows a point raised high enough to be seen over the horizon', () => {
    // An arc's packet is above the ground: at 1 radius up, 75° away is still in sight.
    expect(isBehindGlobe({ lat: 0, lng: 75, altitude: 1 }, camera)).toBe(false);
  });
});
