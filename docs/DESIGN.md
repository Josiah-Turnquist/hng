# How the game is built

Plain ES modules and three.js, no build step during development (`npm run dev` serves the files; `npm start` is the online game server). Everything runs in one browser page; the only worker is the sound generator.

## Conventions

- Units: meters, kilograms, seconds, newtons, m/s. Angles in radians in code (degrees only in data files where noted).
- Axes: +X east (right), +Y up, -Z north (forward). A yaw of 0 faces -Z; positive yaw turns left (three.js convention).
- Models (guns, vehicles, soldiers) are built at real scale facing -Z, with named parts and "anchors" (muzzle, eyes, seats, ejection port...).
- The simulation runs at a fixed 120 steps per second (`src/core/loop.js`); rendering interpolates and runs as fast as the screen allows.

## Main systems

| System | Where | What it does |
|---|---|---|
| Terrain | `src/world/terrainGen.js`, `heightfield.js`, `terrainMesh.js` | 2 km heightfield at 2 m (town) with surfaces per cell (grass, dirt road, mud, fields...), river, roads, craters; GPU-textured mesh with distance detail: 128 m chunks at four levels, the far ones drawn merged in blocks of 2 x 2 and 4 x 4; steep ground is bare rock drawn from the side. |
| Village | `src/world/village/` | Plans the town (buildings, walls, square, bridges, farms) and builds merged meshes (one per material per 100 m chunk, one for a material there is little of, and one shadow-only mesh per chunk that casts for all its solid pieces) plus thousands of collision boxes, door positions, cover points and spawn spots. |
| Countryside | `src/world/vegetation.js`, `src/world/vegetation/` | Woods, copses, bocage hedgerows on earth banks (with field gates), poplars along the roads, orchards by the farms, bushes, and grass, wheat, bracken and flowers that move in the wind. Near plants are instanced 3D models; far ones are impostors (crossed cards baked from the real models). Trunks and hedge banks are solid and stop bullets and sight. Leaves are never a wall in the collision world; bullets lose only a little speed going through them. Tree crowns are partial cover: bots take longer to spot someone behind them the more foliage is in the way (`CollisionWorld.foliageAlong`). Bushes and hedges are drawn too thick to see through, so beyond a few meters they hide a man from the bots completely (`box.dense`, `tactics.leavesBetween`). |
| Collision | `src/physics/collision.js` | Oriented boxes in a 2D grid plus the heightfield. Ray casts for bullets and sight, sphere pushes for bodies and vehicles. Box flags say what a box stops (movement, bullets, sight) and its material. |
| Ballistics | `src/ballistics/` | Drag tables (G1, G2, G7), atmosphere, projectile flight with Heun integration in steps of at most 1/400 s, material penetration and ricochet, armor penetration, and a zeroing solver used for sights. |
| Weapons | `src/weapons/` | Weapon data (`defs.js`), scopes and the rifles that really took them (`scopes.js`: each fitting becomes a weapon of its own), ammunition (`ammo.js`), the mechanism state machine (`weapon.js`: loading, cycling, fire modes, heat), sight alignment (`sighting.js`), the first-person gun (`viewmodel.js`) and procedural gun models (`models/`). |
| Soldiers | `src/actors/body.js`, `src/game/soldier.js` | Body movement (speeds, stances, stamina, steps, falls) and the soldier's health, wounds and weapons. `src/actors/soldierModel.js` is the skinned, procedurally animated model, which also supplies the hit zones. Uniforms and kit are built at real size per army and class (`soldierKit*.js`; garments in `soldierBody.js`, footwear and leggings in `soldierFeet.js`, heads and hands in `soldierHead.js`, equipment in `soldierGear.js`) and textured from one atlas of fabrics, leather, steel and skin (`soldierMaterials.js`), in three levels of detail. `soldierFP.js` gives the player's first-person view his own sleeves and hands; `src/game/soldierView.js` drives the model from the game, including the riding pose bikes report through `riderPose`. `src/game/footShade.js` draws the soft dark patch under every soldier's feet (under the whole body when he lies down) in one draw call for all of them, at every graphics level. Hands are fitted to each weapon's real shape ahead of time: `tools/fit_hands.mjs` writes `src/actors/handHolds.js`, and the game only looks the fits up (run the tool again for a weapon whose shape or hold points change). Finished soldiers are stored compactly by `src/actors/soldierStore.js` (small whole numbers for surface directions, colors and bone weights; men share what does not differ between them), and men of the same army, class and uniform share their finished clothes. What is left to build once a battle is running (a man who joins late, a nearby man whose gear changed, guns nobody has held yet) is done a piece at a time in frames with time to spare: `soldierWork` in `src/game/soldierView.js`. `tests/soldier.test.js` holds the triangle limits per detail level and `tests/soldierStore.test.js` a memory ceiling per man. |
| Vehicles | `src/vehicles/` | `vehicle.js` (rigid hull on raycast suspension, hull contacts, seats, armor plates and damage), `wheeled.js` (engine, gearbox, tires), `tracked.js` (tracks as gripping belts, steering systems, turret and gun), `trackMesh.js` (animated links), `models/` (procedural vehicle models: one built per type and shared by every vehicle of it; a big part casts its shadow as one shadow-only mesh, and beyond 70 m all the wheels are drawn as one mesh). |
| AI | `src/ai/` | `navgrid.js` (walkability grid, its connected areas, and A*; one grid for soldiers and a wider-clearance one for vehicles; a bot's route is worked out a little each step of the battle and handed over when ready, since a long one all at once stalled the battle), `bot.js` (infantry), `tankBot.js` (tank crews). |
| Game | `src/game/` | `game.js` (the match: update order, hits, explosions, vehicles, bots), `player.js` and `vehicleControl.js` (the player), `modes/` (Assault, firing range). |
| Rendering | `src/render/` | HDR pipeline (`pipeline.js`, shaders in `postfx.glsl.js`): contact shadows (SSAO), atmosphere and height fog from depth, edge smoothing (FXAA, 4x MSAA with alpha to coverage, or TAA), camera motion blur, focus blur when aiming, sun rays, bloom, eye adaptation (and an exposure that follows the daylight, so a low sun reads as warm rather than dim), ACES tone mapping and a film grade; cascaded shadow maps; sky with clouds and a late-afternoon sun (each map sets its sun in `maps.js`; the light's color and strength follow from how much air it crosses, `sky.js`); GPU-baked procedural textures; lit soft particles and decals; spent cases. |
| Sound | `src/audio/` | Every sound is synthesized at load (`synth.js` and `recipes/`); `audio.js` plays them with distance, air absorption, the speed of sound and reverb. |
| Server | `src/server/`, `src/net/`, `server/` | Multiplayer groundwork (docs/MULTIPLAYER.md, Phase 0). `src/server/battle.js`: a battle with no graphics, as a game server runs it (and the tests). `src/net/protocol.js`: the messages between browser and server (inputs, snapshots, events), the server's stand-in keyboard, a battle's fingerprint. `src/server/record.js`: recording a battle and playing it back. `server/battle.mjs` and `server/replay.mjs`: run a battle as the server would, and play a recording back. |
| War | `src/war/` | The Generals side, as in the original's strategy game. `warMapData.js` is the original war map (4,248 points, 7,741 supply lines, 23 capitals) and assault team data, written by `tools/extract_warmap.py` from the fan data dump. `warMap.js`: the network and ways along it. `war.js`: the war's rules (assault teams bought with warfunds and set down within command points, marching and taking points, battles fought by a hero or settled on their own, supply, morale, the computer generals, 15 capitals to win). `warStore.js`: the war in localStorage and the command points from soldiers' ranks. Drawn by `src/ui/warMapView.js`. |
| UI | `src/ui/` | The front end (`frontend.js` and a file for each screen and window under `screens/`: the Heroes, Generals and Progression tabs of the original game, see The menus below; `roster.js`: the player's soldiers, ranks and experience, kept in localStorage; `soldierPreview.js`: the chosen soldier in 3D and the weapon pictures, drawn with the game's renderer; `icons.js`: emblems, class and rank badges), the battle map (`battleMap.js`: the battlefield seen from above, for the Generals tab, the loading screen and the deploy map), the pause menu (`menu.js`), the settings pages (`settingsView.js`: Graphics, Controls with the key list, Sound, Screen, each with pages below; Esc and Back go up a level), HUD, sights, scoreboard. |

## One simulation step

`Game.update(dt)`:

1. The player's controls (on foot or in a vehicle) set intents and triggers.
2. Vehicles step (4 sub-steps each for the stiff springs): suspension rays, gravity, drive train, hull contacts, air and water drag.
3. Bots think (every 0.2-0.5 s) and act; every soldier's body moves.
4. Footsteps, vehicles hitting people.
5. Projectiles fly; each hit goes through `Game._onImpact` (soldier wounds, vehicle armor, effects, sound).
6. The game mode updates (captures, timer, spawns).

## How a bullet hits a soldier

The projectile system asks `Game._raycastDynamic` for anything between two positions. Soldiers are tested with a bounding sphere, then the capsules of their posed model (17 body parts). The hit records the part, and the energy the bullet still had. `bulletDamage(energy, diameter)` times the part's multiplier gives the damage; bleeding depends on the wound. If the bullet goes through, it carries on with what speed it has left.

## How a shell hits a tank

Vehicles answer the same ray query with their armor plates (oriented boxes from the model data with real thickness in mm). `ProjectileSystem._hitArmor` compares the shell's penetration at its current speed with the plate's line-of-sight thickness (minus normalization for capped shells) and may decide on a ricochet. A penetration traces the shell on into the hull: modules on its path (engine, transmission, fuel, ammunition, gun, turret ring) are damaged and crew near the path are hurt, more with explosive filler. Tracks are separate plates that break.

## Adding things

- **A weapon:** add its data to `src/weapons/defs.js` (and its cartridge to `ammo.js` if new), a model builder in `src/weapons/models/` with the standard anchors (`muzzle`, `rearSight`, `frontSight`, grips, ejection port), then run `npm test`: the sighting test checks that its sights hit at the zero range.
- **A scope:** add it to `SCOPES` in `src/weapons/scopes.js` with the rifles it was really issued on, and a fitting to `FITTINGS` (rifle, mount, whether it stops clips, whether the iron sights stay usable), then a model builder named after the fitting (the scope bodies are in `models/optics.js`). `tests/scopes.test.js` checks the pair, the loading, the iron sights' line and the zero at every range setting.
- **A vehicle:** add its data to `src/vehicles/defs.js` (mass, engine curve, gears, suspension, armor comes from the model) and a builder in `src/vehicles/models/` following the conventions in `vkit.js`. Add its expected top speed to `tests/vehicles.test.js`.
- **A map:** add a definition to `src/world/maps.js` (terrain shape, river, roads, forests, objectives and lines for Assault).

## Controls

`src/core/input.js` names every action (`DEFAULT_BINDINGS`: up to two keys or mouse buttons each, by position on the keyboard, mouse buttons as `Mouse0` to `Mouse4`) and lists them for the controls menu (`ACTIONS`, with where each is used: on foot, in a vehicle or both). The game asks for actions (`input.is('aim')`, `hit`, `up`), never for raw keys, so a player's changes (saved as the differences from the defaults in `settings.bindings`) apply everywhere. Two actions may share a key only if they are never used in the same place; `tests/controls.test.js` checks the defaults, and the keys page moves a key off any action it would clash with.

## Graphics settings

`src/core/settings.js` lists every graphics option (`GRAPHICS_OPTIONS`: label, plain-English note, choices or range, and whether it applies at once) and the four presets (`GRAPHICS_PRESETS`). `settings.quality` resolves the options into the numbers the renderer reads (shadow maps and their size, edge smoothing mode, texture size...). Changing a setting in the menus calls `App.applyGraphics()`, which passes the new quality to the pipeline (`apply`), the world (`applyQuality`: shadows, terrain, vegetation distances and grass, sky) and the effects; only texture detail waits for the next battle. On the first start the preset is picked from the graphics card the browser reports (`detectQuality`).

Rough cost of each feature at 1920 x 1080 on a mid-range card: shadows are the biggest (each shadow map redraws the scene from the sun; all but the nearest map are redrawn every other frame, taking turns; the village and each vehicle cast through merged shadow-only meshes, so a shadow map costs a draw per village chunk and per vehicle part, not one per material), then 4x MSAA (memory and bandwidth), contact shadows (two half-resolution passes), TAA (one full pass and a copy), focus when aiming (one pass, only while aiming), motion blur (one pass), sun rays (two quarter-resolution passes), bloom (ten small passes), eye adaptation (two tiny passes). Each flash light (Effects: Medium 2, High 4) adds a little to every lit pixel. Knee-high meadow grass is many layers of see-through cards, and the nearest 7,000 clumps are also drawn into the sharpest shadow map: on a slower card, Grass density and Grass distance are the next settings to lower after shadows.

### How sharp the picture is

Two sizes are kept apart. The canvas is as fine as the screen (`App._canvasRatio`: the screen's own pixel ratio, up to 2 and up to six million pixels). The 3D picture inside the pipeline is as fine as the graphics level allows (`App._pixelRatio`, `maxPixelRatio` and `renderScale` in the presets): that is the costly part, since every pixel of it is lit and shaded. Where the canvas is finer than the 3D picture, the pipeline's last pass scales the picture up to it and sharpens it as it goes (after FXAA on Low and Medium). The canvas used to be as coarse as the 3D picture and the browser stretched it, which on a screen with fine pixels left Low and Medium soft beside the crisp words on screen. The number of 3D pixels at each level is unchanged; the extra cost is that one last pass over the finer canvas.

### Texture memory

Measured on the graphics card (every texture, by exact size): 885 MB at High before the two changes below.

- A set of painted textures is a color map, a normal map and a map of occlusion, roughness and metal (`TextureLibrary.get`, `atlas`). The third is kept at half size: it is painted at full size and averaged down two by two (`_halved`), so what is kept is exactly the full-size map's next smaller level of detail. From any distance where the card would have used that level or a smaller one, nothing changes; nearer than that these maps are a little softer. Color and normal maps are untouched.
- A gun finish's textures are painted when the first gun to be drawn in it is built (`makeGunMaterials`, `paintNow`, called from `kit.js` as the mesh is made), not when the materials are made. There are about thirty finishes for three armies' guns at 4 MB each; a battle shows a handful. A far gun (one flat material) paints nothing (tests/gunFinishes.test.js).

## A new version while the page is open

A tab left open across an update goes on running the old game. `ui/updateNotice.js` asks the server which version it serves (`/api/config`, the commit it was built from) every five minutes and whenever the tab is looked at again, and when that is no longer the version the page was loaded from it shows a small bar with a Reload button. The bar shows only while the mouse is free (menus, pause, the deploy screen), never over the fighting. A copy run from a folder, and a server that does not answer, never count as a new version (tests/updateNotice.test.js). This is beside the older check at the start of a battle, which reloads at once when the messages between browser and server have changed (`PROTOCOL_VERSION`).

## Smoke, dust and grass up close

Smoke and dust puffs (`render/effects.js`, the kinds marked `wisp`) are drawn with a lumpy outline, thick in the middle, in strands that curl and come apart as the puff ages; each puff's age goes to the graphics card with it. Solid bits (clods, chips, drops) keep the plain rough-edged spot. A gun makes a fifth fewer puffs than it did and each covers about a quarter less over its life: the numbers were set by measuring what a puff covers, old drawing against new, since a burst of fire used to hide everything in front of the gun. Puffs take three quarters of the sun, as they cannot tell whether they hang in shade.

Grass (`world/vegetation/materials.js`, `makeGroundMaterial`): farther from the camera fewer clumps are kept, each wider. A clump that comes in as the camera nears widens where it stands, from a sliver to its full width and already at three fifths of its height or more, instead of rising out of the ground; within the full-density distance every clump is all there. (A dissolve by dots was tried first and made the whole picture look fuzzy: three clumps in ten beyond that distance are part way in at any moment.) All of this is done on the graphics card: what the processor does for grass is unchanged.

A tank's own picture on screen is `Hud._updateTank` (`ui/hud.js`); the parts and which just got worse are in `ui/tankReport.js` (tests/tankReport.test.js).

## Loading a battle

`Game.load` builds the land (three fifths of the bar), then the route grids, the soldiers and vehicles, and last the picture. The bar's message says what is really being done at each stage ("Finding the ways through", "Mustering the soldiers", "Readying the picture"); `load` gives the page one frame to show each message before the work behind it starts.

The programs the graphics card needs (one per kind of material) are asked for ahead of the first frame, with `Game._warmPicture`: once for the land before the soldiers are dressed, and once for everything at the end. It must run after the effects are made, because the lights in the scene are part of what each program is; asked for earlier, every program came out as one the game never draws with. Where the browser can compile in the background this work goes on beside the rest of loading; where it can't, programs are compiled when first drawn, as before. The texture painter's programs are not asked for ahead: a battle paints with about a quarter of them, and which quarter is only known as the land is built.

`App.start` keeps the loading screen up until three frames have been drawn (four seconds at most), since the first frames are the slowest of the battle.

Memory: the soldiers' outfits are shared between men of the same army, class, kit and level of detail (`soldierModel.js` `outfitFor`). What is kept of each is only what is used again: the finished geometry at full detail, and at the two lower levels the builder (each man's own body is merged into it), packed into plain number lists with `SkinBuilder.pack`. Keeping every builder as it was built held 280 MB in a battle of 48 men, a third of the page's memory.

## Rules put right by the bug sweep (November 2026)

A review of the whole game, area by area, each fault tried before and after. What a later change must not undo:

- **A reload stopped half way never leaves a dead gun** (`weapons/weapon.js`). Cancelling a reload after the magazine, clip or rounds are in leaves the bolt open or the gun uncocked. `needsChambering` says so, `canReload()` then allows a reload that does only that last step (no rounds used), and pulling the trigger starts it too, which is how bots get out of it. `fill()`, used when a soldier comes back in, also stops whatever the gun was doing. A test walks every weapon through a cancel at every step (tests/weapons.test.js).
- **A grenade that knocks off something hurts nobody** until it goes off (`Game._onImpact`, kind `bounce`).
- **Coming back in** is `Soldier.revive()` for every mode: whole, standing, rested, own loadout gun with its badges, first aid again, and nothing kept from the last life (who wounded him, a throw under way falls as a live grenade: `throwing.js`).
- **Vehicles are not made inside one another.** A wrecked jeep or motorcycle is put back on its spot only when no other vehicle stands there (`modes/assault.js` `SPOT_CLEAR`, `vehicles/bikeSpots.js` `_taken`). Should two overlap all the same, the push between them stops once they part at 2 m/s (`vehicle.js` `PART_SPEED`), a wheel does not take another vehicle's top for ground (`bike.js`), and pushes on a resting vehicle are not saved up for when it wakes.
- **Wrecks of tanks that crews brought in go after three minutes** (`TANK_WRECK_STAYS`), once nobody is in them; working tanks stay.
- **A seat's machine gun is let go when its seat empties** (`Vehicle.releaseGun`), and a player's shots are collected only from his own seat's gun.
- **Getting out on a bridge** stands the man on the deck (`Vehicle.standingHeight`), not on the ground under it.
- **Bots**: stuck is judged over a second and a half as well as step by step (`ai/bot.js`); a tank stuck three times in one place leaves that point for a while (`ai/tankBot.js`); a tank crewman whose tank is wrecked under him fights on foot; tanks do not fire through their own men; a route is not handed to a man who is no longer where he asked for it (`ai/navgrid.js`).
- **The war** (`war/war.js`): a team set down where a battle is on joins it; enemy teams left on one point fight for it; an army knocked out loses the battles it is in.
- **Menus**: a window is taken away through one function (`ctx.shutWindow`, set by `ui/screens/window.js`) so its Esc key never outlives it; keys typed into a text box are not the game's (`core/input.js` `typing`), and the keys are forgotten as a battle starts (`Input.clear`).

Known and left alone: two tanks in the town can still wedge for good against things the route grid does not know about. (Binoculars marked nobody online then; since December 2026 they do: docs/MULTIPLAYER.md.)

## One builder for a battle's rules (December 2026)

A battle is put together in the browser (`Game.load` in `game/game.js`) and on the game server (`makeBattle` in `server/battle.js`). Each used to list its parts by hand, and whatever was added to one was missing from the other: dropped weapons were missing online for a while, and binocular spotting until now. The rule: **a part of the game's rules is made in one place**, `assembleBattle` in `game/assemble.js`: the weapons on the ground, spotting, the rounds in flight and what they do, the route grids and the mode. Both sides call it once the world is in hand. What only a screen needs (the picture, effects, the HUD, spent cases, sound) is added by the caller in the one step marked for it; the game server's stand-ins for those are `serverScreen`, in the same file. One difference this put right: on the game server a thrown grenade flying past a bot made him duck and look for the thrower, which it never did offline; both now go by the browser's rule (`Game._onSegment`). A test (`tests/serverGear.test.js`) fails if `Game.load` or `makeBattle` makes a part of its own that is not on its short list of screen parts or of its own state.

## Vehicles and what they got stuck on (November 2026)

A player reported computer crews sitting behind trees for the rest of a battle. In eight-minute battles on eight seeds, bot-driven vehicles that were trying to move stood stuck for 1,534 s in all before, 538 s of it against a tree, and several stood for the rest of the battle. What was found, and what a later change must not undo:

- **A hull is tested against trees and posts with its whole outline** (`Vehicle._postContacts` in `vehicles/vehicle.js`). The hull is otherwise tested at a few points, and a trunk is thinner than the gaps between them: it went in at the middle of a tank's nose, 1.4 m inside the hull, and held the tank fast. Seen from above the hull is a rectangle of its width and length, and anything thin and upright (a trunk, a tree in the village square, a pole: `isPost`) pushes on that rectangle. It has hardly any grip (`POST_GRIP`), so a hull can slide along it and swing off it.
- **A tank can start on a hill** (`Vehicle._autoShift`). Tanks start in second gear; first is a crawler gear for slopes. The gearbox only changed down while the tank was still losing speed, so one that had stopped on a slope of one in six never got going again short of full throttle, and on one in four not at all. Now a tank standing still with the throttle on, in a gear that will not move it, changes down to first. And a change up is made only if the next gear will still pull after the speed lost during the change (a Panzer IV went up a hill a meter at a time, changing up and stalling).
- **The vehicles' route grid** (`ai/navgrid.js`, built in `game/assemble.js` for the browser and the game server alike): trees get a wider berth than walls (`VEHICLE_TREE_BERTH`, 2 m: at 2.4 m the attackers' way in through the woods was cut off); anything from half a meter up is in the way (`minHeight`: tanks drove onto garden walls and sat on them with their tracks in the air); a vehicle in a pocket cut off by those berths starts its route from the nearest ground that joins up (`startHop`); one standing where the grid lets nobody be starts from the nearest open cell it can reach in a straight line, not one on the far side of a wall (`_startCell`); and a place can be closed for a while (`closeFor`).
- **Bot tanks** (`ai/tankBot.js`): a corner of the route counts as reached from a few meters off only if the way straight on to the next is clear (reached from 6 m off whatever lay between, they cut every corner across the thing the route went round); stuck while driving on, they back off and the place ahead is closed for a minute so the next route goes round it; stuck while turning on the spot (a long hull cannot swing with a trunk against the middle of its side) they drive straight on to get clear, and the next time straight back; backing that gets nowhere turns into going forward; asked to go and not going, they give it all the throttle they have.
- **The last resort** (`TankBrain._stranded`): a bot tank with somewhere to go that has got nowhere for a minute is set down on clear ground close by, as abandoned bicycles and jeeps are brought back. Only when no player is within 90 m of it or of where it is set down, and never while it holds by its point or has someone to fire at.
- **Riders** (`ai/riderBot.js`): the feelers of a sidecar outfit start at its two sides (the sidecar met trees the rider himself had cleared), and a rider steering round something close keeps a walking pace up rather than stopping dead, where the bars turn nothing.

After: 1,049 s stuck in all on the same eight battles (189 s against a tree), and the longest a tank stood stuck fell from the rest of the battle to between 22 s and under four minutes (most under two). The count is rough: battles play out differently after any change, so it moves by a few hundred seconds from run to run. A tank standing still is often not stuck: bot tanks stop to fire, and hold within sight of the point they are supporting (`holding`). Tests: tests/vehiclesAndTrees.test.js.

Still known: the church steps and a few village corners still stop a bot tank until the last resort moves it.

### Bicycles, motorcycles and their riders (December 2026)

Measured with `node tools/rides.mjs` (12 a side, seeds 1 to 6, eight minutes each; `--each` lists every place).

**Fewer parked machines.** A battle carried 53 (39 bicycles, 14 motorcycles; 66 vehicles in all at 30 a side with the jeeps and tanks). Over the six battles none of the defenders' 8 at the objectives (a row of two bicycles and a solo and a sidecar motorcycle at each) was ever ridden by a bot, and of the 10 bicycles beside village doors one was, once, for 100 m: the defenders' way to the fight is a short one through the village, never the 200 m a ride needs. Those 18 are gone (`placeAssaultBikes`). What is left is all used: at each of the attackers' five ways in, a row of two bicycles and their army's solo and sidecar motorcycles (in 56 of 60 chances a motorcycle was ridden, 21 km in all), and a bicycle at each of the 15 other points (ridden in 18 of 90, 6 km). 35 now, a third fewer, not half: going further would cut machines that are ridden. Standing machines cost little: their own steps take 0.2 to 0.3 ms of a 2.5 to 4 ms battle step at 30 a side, most of it eight bicycles on hillsides that seemed to turn slowly on their stands and never went to sleep (put right below). Ridden machines cost more (0.7 to 1.2 ms).

**Parked machines on slopes come to rest.** A parked bicycle on a hillside never went to sleep. It was not turning: its heading swung one way and back again every sub-step (about 0.1 rad/s each way), so it never counted as still. The tires' sideways grip at a walking pace and below is worked out to stop each wheel's sideways sliding within one sub-step, as if each wheel carried its share of the machine's weight in a straight line. But a sideways push at a wheel also turns the machine about its middle, and a light machine with its wheels far apart turns easily: worked out on the weight alone, the push was about twice too big for an empty bicycle (and 1.8 times for an empty solo motorcycle, four times for a ridden bicycle), so each sub-step put the turn right and then as far again the other way. Each wheel now counts what turning the machine costs as well (`mEff` in `Bike._substep`), and the swinging is gone. A second, smaller fault: that grip pulls only while the machine moves, so on a slope it crept down a little at a time and never quite stopped. Now a machine stood still on the ground with nobody on it is held in place while its brakes, rolling resistance and tires can bear the pull of the slope (`held`, under 0.05 m/s and 0.05 rad/s); anything more (a shove, a vehicle driving into it, a slope too steep) and it moves as before. Riding is unchanged. Every parked machine on the town map is now asleep within a few seconds. Tests: tests/parkedBikes.test.js (bicycles and motorcycles on level ground and slopes of 11 and 18 in 100, facing up, down and across: still and asleep; and shoved, or driven into by a jeep or a motorcycle, they still move and fall).

**Riders** (`ai/riderBot.js`):

- **He aims only where he can go straight.** He follows his route by aiming 4 to 16 m along it; aimed past a bend, the line cut across the tree or hedge bank the route went round. Now the point is brought back along the route until the straight line to it is open on the grid (`clearLine`), to no less than 3 m, as tanks keep to their corners.
- **Passing a corner no longer ends the ride.** After a corner the leg he was on was not worked out again, so the way left looked like the few meters to the corner just passed and he got off there as if at the end of his route.
- **Stuck, he gets the machine out.** Stopped for three seconds, he feels along what stopped him (rays fanned out ahead, then along its face to either side) and closes each piece to the routes for a minute, on the bikes' grid and on the vehicles' grid, so jeeps go round it too (nothing is closed for another vehicle). Then he gets off, waits up to 2.5 s for the new route, and walks the machine back up to 2.5 m and round by hand to face along it, onto clear ground, and gets back on. He really walks it, as a man on foot: upright, at a walk, beside its left handlebar and facing the way he goes, so his walking, his footsteps and what other players see online are a man on foot's. Each step the machine is set where his place at its bars says it has got to on its way round (`Bike.walkBy`), upright, a solo machine leaning a little toward him, off its stand; let go, it goes back on its stand. The game does not push him off it as it pushes a man out of a vehicle he walks into (`Game._runOver`; he counts as having just got off it). Held by something so he gets nowhere for three seconds (or after twelve), he gets on where it is; knocked well away from it, he leaves it. Backing off with his feet could not move a 400 kg sidecar outfit up a slope of one in nine; a human player's motorcycle is as it was. Stuck five times in one place, or eleven times in one ride, he gives the ride up.
- **Online, the server's corrections reach a ridden machine.** The browser runs the machine a player rides from his own keys and puts right what differs from the server by moving its body. A bicycle or motorcycle goes by numbers of its own and writes its body from them each step, so each correction was undone at once and the two drifted 0.9 to 2.9 m apart. The machine is now told its body was moved (`bodyMoved` in `vehicles/bike.js`); at the same places it stays within 9 cm (`tests/onlineState.test.js`).
- **Rivers.** Water over half a meter is closed to two wheels on their grid (a bridge deck stays open), and with deep water straight on he slows to what lets him stop short of it and brakes at once: bicycles taken down to a ford too fast ran on into the river and stood in it.

| | before | after |
|---|---|---|
| rides (got on) | 201 | 179 |
| got off near the goal | 39 | 51 |
| got off on seeing the enemy | 106 | 93 |
| given up stuck | 34 | 1 |
| found no route | 5 | 6 |
| thrown off or wrecked | 11 | 17 |
| times stuck (backed off, or turned round by hand) | 144 | 77 |
| time riding | 112 min | 124 min |
| stopped while riding | 13.2 min (12%) | 8.1 min (7%) |

Before, the 34 given up stuck were at a few places: a tree by (625, -472) 11 times, a tree by (-542, -484) 9, a tree by (594, 83) 5, hedge banks by (706, 146) and (681, 140) 5, a Sherman 2, and bicycles in the river 2. After, one bicycle near a stone wall by (83, 298). Battles play out differently after any change, so the counts move from run to run. Tests: tests/riders.test.js.

## A battle on the game server (December 2026)

A battle on the server has no screen, so it builds only what its rules play on: the ground (heights and surface types), the river's water level, the collision boxes of the village and the countryside (with their `tree`, `trunk`, `dense` and `village` marks), the village's doors, cover and spawn spots, the route grids, the capture points, the soldiers and the vehicles. `server/battle.js` `makeTown` builds the village and the plants with `noScreen`: every modeling call still runs (so every collider, door and cover point comes out the same), but no vertices, meshes, prop shapes or plant pictures are made (`village/geom.js` `VillageBuilder`, `village/props.js`, `vegetation.js`). The browser never passes `noScreen` and builds as before.

The town comes from the map's own seed, not the battle's, so a program builds it once. The boxes are then packed into plain number arrays (`physics/collision.js` `packBoxes`), and what was needed only while building (the terrain generator's road and forest maps, the village's plan) is let go. Each battle unpacks its own copies of the boxes into its own collision world (`unpackBoxes`: every number as it was, not worked out again), since vehicles add boxes as they go and queries mark the boxes they have seen; the ground and the water, which never change, are shared. On the server each battle runs in its own thread: the first battle's thread hands the finished town back (`sharedTown`: the heights, surfaces, river distances and packed boxes moved into memory the threads share, read and never written), and the main thread gives it to every later battle's thread (`useTown`, `roomProxy.js`), which then skips building it. The route grids are still built by each battle: the places a battle closes for a while (`closeFor`) are written into its own grid. Each grid keeps its own search working space (`ai/navgrid.js`): a search is worked out a little each step (`findPathSoon`, `tick`) and the men's and the vehicles' grids each have one under way at the same time, so two grids cannot share one set (the bikes' grid shares the vehicles', through the one queue). The working space is three arrays of one number a cell (the cost so far, where each cell was reached from, and which search last saw the cell and whether it is done with), and a heap of cells still to look at that starts small and grows only as far as a search needs.

Vehicles on the server carry no shapes (`vehicles/models/index.js` `bareVehicle`, used by `vehicles/index.js` when `game.headless`). A vehicle's rules need its model's skeleton: the parts as placed groups (the turret, the gun and the wheels turn and move them), the anchors (seats, eyes, muzzles) and the meta (armor plates, modules, pivots, bounds). The bounds are measured from the shapes, so each kind is built once in full and only the skeleton is kept; every vehicle gets new groups placed as the model's parts, and none of the geometry, materials, shadow stand-ins or far wheels. Nothing in the rules reads a vertex: the hit marks and the scorching (`vehicles/effects.js`) find no meshes and do nothing, and the rest of the effects only run when a frame is drawn. `server/battle.js` builds every kind's skeleton once per program, before the town, so that the memory let go after each full build is used again for the town rather than kept unused. The browser is unchanged: it is never headless.

The rule: the world a battle's rules see must be the same, to the last number, whatever is skipped. `tests/helpers/worldFingerprint.json` was written from the build that still made the meshes; `tests/battleMemory.test.js` checks a battle built now, a second battle in the same program, and a battle in a thread on a handed-over town against it. A change that alters the rules' world on purpose writes a new one.

Measured with `node --expose-gc tools/battleMemory.mjs` (30 a side with vehicles, seed 3, 60 s of stepping): resident memory 465 MB before, about 400 to 410 MB after; the battle's live objects and arrays 272 MB before, 217 MB after (arrays 197 MB to 139 MB). Three battles in threads, started one after another: 1,165 MB before, 945 MB after, and the second and third start without building the town (two to three seconds each). What was left then was mostly the vehicles' models (about 77 MB of vertex arrays), the two route grids (44 MB, 32 MB of it search working space) and the collision boxes (about 27 MB of objects).

After the vehicles lost their shapes and the grids their spare working space: the battle's live objects and arrays after 60 s about 120 MB (arrays 139 MB to 49 MB; the grids 26 MB together), resident after ten seconds about 282 MB. Resident memory after a minute is now set mostly by when the JavaScript engine tidies its memory, not by what the battle keeps: stepped at the real pace, its heap fills with garbage to about 275 MB before a full collection, and the memory it then frees stays with the program, so the program sits at about 440 to 460 MB after a minute, as it did before these cuts. Engine settings close the gap at a cost in step time (measured on one battle stepped flat out): a 256 MB old-generation limit gave about 285 MB resident and steps 12% slower, `--optimize-for-size` about 215 MB and steps 33% slower. A limit too low stops the battle's thread when it is reached, so one would be set with care, per battle thread (`resourceLimits` on the Worker). The system's memory allocator also keeps about 70 MB it was given back during building; `MALLOC_ARENA_MAX=1` with a lower `glibc.malloc.mmap_threshold` returned most of it.

## The menus

`ui/frontend.js` `showFrontEnd(app)` is the one way in: it builds the page, the top bar and a shared context, draws the Heroes screen, and resolves with the battle options when the player goes into battle (taking away every window, key and listener it set up). Each screen and window is a file of its own under `ui/screens/`:

| File | What it holds |
|---|---|
| `heroes.js` | The Heroes screen: roster and its filter, the soldier's name plate and badges, the loadout column, Next up, the recruit panel |
| `gear.js` | The gear window for a loadout slot, with the shop for what he has opened |
| `upgrades.js` | The upgrade window for a gun, with its bars |
| `kit.js` | The badge, tank and uniform windows |
| `ribbons.js` | What each ribbon opens, the ribbons overview and one ribbon's levels |
| `battle.js` | The Ready box and the window for choosing a battle |
| `generals.js` | The Generals screen: the war map, assault teams, the buy window; and the screens before a war (become a General, choose an army, waiting for the shared war) |
| `progression.js`, `settings.js`, `about.js` | Those screens |
| `friends.js` | The friends and party window |
| `topBar.js` | The top bar: its page text, drawing it, the account and full screen buttons |
| `window.js` | `openWindow`: a window over the screen, closed by Esc, the cross, OK or a click outside |
| `common.js` | Page helpers (`el`, `esc`, `fmt`), the tanks of each army, the enemy of a staged battle |

The rule: **a screen's state lives in its own file.** What screens truly share is passed to them in one context object (`ctx`, listed at the top of `frontend.js`): the app, the roster and its save, the lobby and the war, the soldier preview, `show` and `go`, `topBar`, `openWindow`, and the three things that change as the player moves about (`screen`, `view`, `shutWindow`). A screen's own state (the roster filter, whether the online battle was chosen, the war map's selection) is made inside its file, once each time the menus open, never kept at the top of a module, where it would outlive the menus.

`npm run clickthrough` (`tools/clickthrough.mjs [outDir]`) starts the game server, opens the menus in a browser and presses through every screen and window it can reach, failing on any page error or if the menus vanish; with `outDir` it saves a picture of each. Adding a screen or window is a line or two there.

## A list both sides keep (December 2026)

The rule: a fact the server and the browser must agree on is declared once. A list the browser keeps as the server has it (who is in the battle, the scoreboard, the weapons on the ground, the enemies a side has marked) is one `add` on the server and one `on` in the browser, and nothing else (`src/net/shared.js`):

- On the server, `battleLists` in `src/server/room.js`: `lists.add('p', { make: pickupList, every: 2 })`. `make(game, team)` returns the message; `per: 'team'` makes one for each side and sends each side only its own; `every` is how many steps between checks. Each check the list is made and sent to a player only if it differs from what he was last sent, so no "has it changed" flag is needed. A list whose message has a clock in it (the marks' time left) gives a `hint`: a short text that changes only when the list must go again. A player joining or coming back is sent every list with his welcome, the roster first.
- In the browser, `OnlineBattle` in `src/net/online.js`: `lists.on('p', (m) => this._pickups(m))`. A list that came before anyone asked for it is kept and handed over at once.

The message keeps its own short key (`k`), which no other message may use. Tests: `tests/sharedLists.test.js`.

## What others do with their hands, online (December 2026)

Online, other men were seen moving, aiming and firing, but not reloading, working a bolt, throwing, striking, bandaging, using a kit or mending a vehicle: their models stood holding the gun. The server now tells each player (`src/net/doing.js`). It reads what a man is doing off its own battle, never from what a browser says, and says it once as he starts: which action, how far into it he is, and how long it takes. The browser plays the rest by itself, so an action first seen halfway (he came near, or the player is back after a dropped connection) is drawn from halfway. A second word comes only if he stops early or jumps ahead. It is told only of men the player is sent anyway, within 120 m for the naked eye and further by as much as a scope, binoculars or a tank's sight brings them nearer. In a battle of 30 a side it comes to under 20 bytes a second for each player, out of some 85,000.

`src/game/soldierView.js` poses every soldier's hands from the same record, offline and online, so a new action is one more kind in `doing.js` and nothing else on the way. Kinds travel by number: new ones go at the end, and the protocol version goes up. The gun in his hands is not part of it: that is in his row of the snapshot. `node tools/doing_check.mjs` acts out each thing between two players and prints how closely the one watching sees it; the test is `tests/onlineActions.test.js`.

Two more things travel the same way, and neither is an action. A man who is hit flinches for about a quarter of a second (`src/actors/soldierFlinch.js`): his shoulder goes back for a hit in the chest or arm, his hips give for one in the leg, and he ducks from one to the head. It is laid over the drawn body after the pose is made, so his hit zones, his eye and where his gun points are untouched, and it runs from the same code offline and online. The server tells a player of an enemy's flinch only while that enemy is in plain sight, since it says he is hurt; his own side is always told. Falls, crashes, fire, harm under 2 health and tank crews cause none. The second thing is what a man has used up: a launcher that has been fired is drawn empty until it is loaded again, and the hand is empty after the last grenade. The test for the flinch is `tests/flinch.test.js`.

## Poses and motion that pass through nothing (December 2026)

Soldiers are posed in code, so nothing stops a gun from being drawn inside a chest or a thumb inside a palm except checking. Each part of the posing has a tool that poses the real soldiers with the real guns and vehicles, measures what looks wrong, and prints the worst cases first with one total. Each has a quick test that holds its total. Run the tool before and after any change to a hold, an action or a seat, and look at pictures too: a number can go down while the picture gets worse.

| Tool | What it measures | Test |
|---|---|---|
| `tools/pose_check.mjs` | On foot: every weapon in every stance and change of stance. How deep the gun is in the body, head, limbs or ground; wrists and elbows past what a man can do; with `--motion`, joints or the gun leaping between frames. `--json` and `--against` compare where the eye is and where the gun points with an earlier run. | `poseCheck` |
| `tools/hand_check.mjs` | Every thumb and finger in every hold and action, in the outside view and the player's own: joints past their range, flesh inside flesh, sudden jumps. | `hands` |
| `tools/action_check.mjs` | Reloads, bolts, firing, throws, blows, bandaging, kits, changing weapon and dying: gun, magazine or hand in the body or ground, the hand off the part it works, leaps. | `actionCheck` |
| `tools/fp_check.mjs` | The player's own view: hands inside the gun, the hand off the part it works, the gun out of the picture or filling it, the gun in a wall, leaps. | `firstPerson` |
| `tools/seat_check.mjs` | Every seat of every vehicle with every army and gun, still, driving, turning and on bumps: man in vehicle, man in man, gun in either, feet and hands off their places. | `seatCheck` |
| `tools/motion_check.mjs` | The machines themselves: tracks and wheels against ground speed, tires in bodywork, men jumping into seats, the dead left in or under a vehicle, tank gun recoil. | `vehicleMotion` |
| `tools/doing_check.mjs` | What a watching player sees another man do online. | `onlineActions` |
| `tools/battle_watch.mjs` | Whole battles, offline and online, with every man drawn as the page draws him: guns, joints, hands, seats and leaps as above, and limbs in the ground, men and guns in walls, feet in the air. Lists causes, what a player sees the most first. `--also` adds men thrown by walls, men lying on floors and stairs, and reloads cut short. | `battleWatch` |

The other tools look at one pose or one change at a time, mostly on flat, open ground. `battle_watch` looks at what comes of it when bots fight: slopes, houses, crashes, and changes that overlap. A battle with the same number plays out the same every time, so the battle, second and man it prints are enough to find a fault again; `--out` also keeps the pose of every man round the worst case of each cause. It counts what is there now and is no list of what is allowed: lower the limits in the test when something is put right.

How the parts fit together:

- **Thumbs.** A thumb is three joint turns, each kept inside a person's range (`poseHand` in `soldierRig.js`), so a mix of two thumb poses is always a possible thumb. It used to be bent toward a point, and folded double when the point was near the wrist.
- **Hands on guns.** `tools/fit_hands.mjs` fits the resting holds to each gun's shape (`handHolds.js`); `tools/fit_hands_fp.mjs` fits the working hand in the player's own view to bolts, clips, magazines, belts, covers and slides (`handHoldsFP.js`). Run them again for a gun whose shape or hold changes; `handsOnGuns` and `firstPerson` tell.
- **Carries and holds on foot** are in `soldierArms.js`, by kind of gun and by how far its magazine, drum or bipod reaches. Limbs move over at a limited pace, never in one frame.
- **Reloads** are in `soldierReload.js`, one set of movements for each kind of feed (clip, magazine, drum, side magazine, belt, pan, pistol, revolver, rocket).
- **Seats.** Each car and lorry seat has its own pose in `src/vehicles/carSeats.js`; riders of two-wheelers take theirs from `RIDERS` in `bikeDefs.js`. Getting in, out and across takes about half a second and a man killed in his seat falls out (`src/vehicles/mount.js`). A tank's barrel alone runs back when it fires (`gunRecoil.js`).

All of it is drawing. Where a shot leaves and goes, where the eye is when aiming, every timing, the hit box file and the armour are as they were; the tools and tests compare them. Hit zones follow the drawn bones, so a man is hit where he is seen.

Known leftovers, worst first: machine guns and the PTRD aimed steeply down while lying put the bipod or barrel into the ground (fixing it moves the eye); launchers carried in a seat reach into the man or his neighbour; the crew of a rolled-over car stay seated; a thrown rider does not tumble; no hand loads a rocket or a revolver in the player's own view, and no loose clip is drawn; a living man does not flinch when hit.

## Debug pages

Open these through the dev server:

- `debug/guns.html?gun=kar98k` (or `gun=all`; `sight=1&range=300` shows the sight picture)
- `debug/vehicles.html?id=tiger1&armor=1` (`hp=0.15&marks=8` for the paint at that health and sample hit marks)
- `debug/soldiers.html?pose=walk&cls=all` (`close=face|hands|kit|back|feet` for close-ups, `pose=bicycle` for a rider, `fp=kar98k` for the first-person arms)
- `debug/seats.html` (men in and on any vehicle: every seat, still or driving, and strips of moments for getting in, firing and dying in the seat; its options are listed at the top of the file)
- `debug/village.html?view=aerial`
- `debug/vegetation.html?view=lane` (or `aerial`, `forest`, `hedge`, `wheat`, `orchard`; `cam=x,y,z,yaw,pitch` for any view)
- `debug/audio.html`
- `debug/textures.html`
- `debug/battlemap.html?map=town&world=1&live=1` (the battle map as the deploy screen shows it; without `world=1` as the menus show it before the terrain exists)
- `debug/graphics.html?view=river&quality=high&aa=taa` (the world through the real pipeline with any graphics option; `fx=explosion|smoke|muzzle|impacts` for effects, `dof=1` for focus when aiming)

`node tools/shot.mjs "map=town&quality=low" out.png` takes a screenshot of the game in a headless browser.
