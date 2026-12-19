import { render, screen, within } from '@testing-library/angular';
import { GlobeFallback } from './globe-fallback';
import type { GlobeRoute } from './globe-route';

const ROUTE: GlobeRoute = {
  markers: [
    { id: 'origin', kind: 'origin', hopIndex: null, lat: 39, lng: -77, colour: '#fff', faint: false, label: 'Origin: Ashburn, US (approximate)', highlighted: false, selected: false },
    { id: 'hop-4', kind: 'hop', hopIndex: 4, lat: 51, lng: 0, colour: '#fff', faint: false, label: 'Hop 4: London, GB (approximate)', highlighted: false, selected: false },
  ],
  arcs: [
    {
      id: 'origin-hop-4',
      fromId: 'origin',
      toId: 'hop-4',
      startLat: 39,
      startLng: -77,
      endLat: 51,
      endLng: 0,
      hiddenHops: 3,
      dashed: true,
      label: '3 hops not shown',
      faint: false,
    },
  ],
  labels: [{ id: 'origin-hop-4', text: '3 hops not shown', lat: 50, lng: -40, faint: false }],
  countries: [],
  nameServers: [],
};

describe('GlobeFallback (FR-27)', () => {
  it('explains that the globe needs WebGL and lists the Route as text, with the Hops not shown', async () => {
    await render(GlobeFallback, { inputs: { route: ROUTE } });

    const region = screen.getByRole('region', { name: 'Route' });
    expect(region.textContent).toContain('needs WebGL');
    const items = within(region).getAllByRole('listitem').map((item) => item.textContent.trim());
    expect(items).toEqual(['Origin: Ashburn, US (approximate)', '3 hops not shown', 'Hop 4: London, GB (approximate)']);
  });

  it('lists the Placed name servers apart from the Route, as the globe draws them (#94)', async () => {
    const nameServers = [
      { id: 'name-server-2', lat: 48.86, lng: 2.35, zone: 'example.com', label: 'Name server for example.com: ns1.example.net, Paris, FR (approximate)', faint: false },
    ];
    await render(GlobeFallback, { inputs: { route: { ...ROUTE, nameServers } } });

    const route = within(screen.getByRole('region', { name: 'Route' })).getAllByRole('listitem');
    expect(route.map((item) => item.textContent.trim())).not.toContain(nameServers[0]?.label);
    const servers = within(screen.getByRole('region', { name: 'Name servers' })).getAllByRole('listitem');
    expect(servers.map((item) => item.textContent.trim())).toEqual(['Name server for example.com: ns1.example.net, Paris, FR (approximate)']);
  });

  it('lists no name servers when none is Placed', async () => {
    await render(GlobeFallback, { inputs: { route: ROUTE } });

    expect(screen.queryByRole('region', { name: 'Name servers' })).toBeNull();
  });

  it('says nothing is placed yet when there is no marker', async () => {
    await render(GlobeFallback, { inputs: { route: { markers: [], arcs: [], labels: [], countries: [], nameServers: [] } } });

    expect(screen.getByRole('region', { name: 'Route' }).textContent).toContain('No location to show yet.');
    expect(screen.queryByRole('list')).toBeNull();
  });
});
