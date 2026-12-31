# On The Run

A browser remake of **FFX Runner** by Officine Pixel, the mid-2000s Shockwave game also released as
*On The Run* and *Alias Runner*. Built with TypeScript, Three.js and Rapier.

## Run it

```bash
npm install
npm run dev      # play locally
npm test         # drives the car through the city without a browser
npm run build    # production files in dist/
```

Arrows or WASD drive, Space brakes, Down at speed is the handbrake. R restarts, P pauses, M turns the sound
off and T opens the handling sliders.

On a phone or tablet, a thumb stick replaces the keys. Push it to drive and steer, pull it down to reverse, or at
speed to handbrake turn. It shows up on any touch screen at the first touch, and a key press hides it again.

## Publish it

Every push to `main` runs the tests, builds the game and publishes it to GitHub Pages. Turn this on once in the
GitHub repo under Settings > Pages by setting the source to GitHub Actions.

## Status

- [x] 1. Drivable city: original collision world, car, chase camera
- [x] 2. Core loop: fuel, damage, pickups, HUD, restart
- [x] 3. Enemies: the van, the ramming jeep, the ambush jeep
- [x] 4. Story: traffic light, level crossings, train, truck, endings
- [x] 5a. Sound and a smaller download
- [ ] 5b. Finish: particles, original screens, gamepad

## How it is put together

- `src/sim/` is the game itself, with no rendering. `game.ts` runs one frame.
- `src/sim/run.ts` holds the rules: fuel, damage, score and how a run ends.
- `src/sim/story.ts` runs the story from the red light to the last train.
- `src/sim/rivals/` is how the other cars think. `rival.ts` holds what they share.
- `src/audio/` plays the original recordings. It watches the game and never changes it. `engine-sound.ts` picks the
  gear you hear.
- `src/render/` draws it. The display blends between game frames.
- `public/assets/city.json` comes straight from the original game file: 287 collision bodies with their mass,
  friction and bounce, plus zones, pickups and cameras.

Things worth knowing before changing the simulation:

- Units are feet, Z is up, gravity is 32.
- Each frame is 0.04 s of physics, but the original timeline runs at 30 frames per second. The game therefore
  runs 1.2x faster than its own clock. Handling numbers are per frame, so changing either value changes how the
  car drives.
- Fuel and damage use the original's numbers. A tank is 4000 frames of throttle, about 133 seconds. Walls cost 0.2
  points of 100 per metre per second of impact, rival cars 2, and each flip 12.
- Cars collide with the original's hidden collision bodies. Ground checks and the camera use the visible city.

The rivals:

- The van follows you everywhere. If it loses you, it reappears on your trail just out of view.
- The first jeep drops off the flyover, then keeps coming from behind the camera to swerve into you.
- The second jeep waits at nine hiding places along the route, one after another.
- They only teleport while outside the camera's view. That check ignores buildings, as in the original.
- None of them can pass the last level crossing, so reaching it is how you get away.

How a run goes:

1. Wait for the green light, then follow the road round to the first level crossing. Its gates shut in front of you.
2. Go round again. When you come out of the tunnel, a short scene shows the gates opening.
3. Cross the tracks, get past the truck that pulls out, and carry on along the canal.
4. The last crossing starts to close as you approach. Get onto the tracks within five seconds and you escape.
   Miss it and you are trapped.

Deliberate differences from the original: the handbrake steers the way the key points (the original reversed it),
a flipped car recovers in under a second instead of up to four, a car that ends up under the map is put
back, the van gives up sooner when it is stranded in a part of the city that has unloaded, and the ending uses a closer
lens. The first crossing also opens if you get home without using the tunnel, where the original left it shut for good.

The pickups' size, reach and spin speed are estimates, because the original stores them in a mesh format we cannot read.
So are the size of the story's triggers and the first train's timing.

## Rebuilding the assets

```bash
git clone https://github.com/OfficinePixel/ffx_runner
git clone https://github.com/ilianmilenov12-max/ffx-runner-skoba.eu
npm run assets:physics -- ffx_runner/original_files/director/FFXRunner6.dir
npm run assets:pictures -- ffx_runner/original_files/director/FFXRunner6.dir
npm run assets:models -- ffx-runner-skoba.eu/assets
npm run assets:sounds -- ffx_runner/original_files/SFX    # needs macOS
```

## Credits and licence

GPL-3.0, like the original. The game, city, cars and textures are by the people in [CREDITS](CREDITS).

- Original source and assets: [OfficinePixel/ffx_runner](https://github.com/OfficinePixel/ffx_runner)
- glTF models, enlarged textures and the test route: [Skoba's web port](https://github.com/ilianmilenov12-max/ffx-runner-skoba.eu)
- Readable game scripts: [mattbruv/OnTheRun](https://github.com/mattbruv/OnTheRun)
- Havok file format and behaviour: [DirPlayer](https://github.com/igorlira/dirplayer-rs)
