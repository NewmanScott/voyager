# Use globe.gl for the globe, not NGXUI's globe components

The brief asks for NGXUI wherever it fits. NGXUI is a library of decorative effects. Both of its globes (`ngx-globe` on cobe, and `ngx-three-globe` on three-globe) keep their scene private and provide no click events, pause, speed control or access to zoom. Clicking Hops, attaching popups and controlling Replay all need those. We wrap `globe.gl` (three.js + three-globe) in our own Angular component instead. NGXUI is used only for decorative touches, and form controls and overlays are built with Angular CDK + Tailwind.

## Consequences

- NGXUI packages set the Angular major: Angular 21 when they were added, Angular 22 since #117 (ngx-number-ticker 5 needs it).
- The globe wrapper is a thin adapter. Its inputs and events are tested, but its WebGL rendering is not.
