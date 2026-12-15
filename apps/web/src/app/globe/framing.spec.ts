import { framePoints } from './framing';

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
