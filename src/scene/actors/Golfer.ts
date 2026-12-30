/**
 * The golfer: Microsoft Rocketbox Male_Adult_14 (MIT), retargeted to a CMU
 * motion-capture swing (subject 64, trial 10) by scripts/blender/golfer_build.py.
 * glTF axes: faces +Z, target along +X, origin on the ground between the ankles.
 * Clips: "Address" (one frame) and "Swing" (2.33 s at 60 fps, impact 1.617 s).
 *
 * The club is a manufactured object (not organic), modelled here: a 45.5"
 * driver, steel-grey graphite shaft, black rubber grip, a 460 cc head. It is
 * fitted at address (head just behind the ball, grip between the hands) and
 * then parented to the right hand bone, so the swing carries it.
 */
import {
  AnimationMixer, Bone, CylinderGeometry, Group, LatheGeometry, Mesh, MeshStandardMaterial, Quaternion,
  SphereGeometry, Vector2, Vector3, type AnimationAction, type Object3D,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export const SWING = { impact: 1.6167, duration: 2.3333 };

function buildDriver() {
  const club = new Group();
  club.name = 'driver';
  const L = 1.156; // 45.5 in
  // Shaft along +Y from the head (y = 0) to the butt (y = L), tapering 15.4 -> 8.5 mm.
  const shaft = new Mesh(new CylinderGeometry(0.0077, 0.0043, L - 0.27, 12, 1).translate(0, 0.06 + (L - 0.27) / 2, 0),
    new MeshStandardMaterial({ color: '#3b3f44', metalness: 0.2, roughness: 0.35 }));
  const grip = new Mesh(new CylinderGeometry(0.0118, 0.0098, 0.27, 14, 1).translate(0, L - 0.135, 0),
    new MeshStandardMaterial({ color: '#1c1d1f', roughness: 0.85 }));
  const hosel = new Mesh(new CylinderGeometry(0.0052, 0.0068, 0.07, 12, 1).translate(0, 0.035, 0),
    new MeshStandardMaterial({ color: '#1a1a1c', metalness: 0.6, roughness: 0.35 }));
  // Head: a pear-shaped crown, flattened, toe away from the heel (+X here), face toward -Z.
  const prof: Vector2[] = [];
  for (let i = 0; i <= 16; i++) { const t = i / 16; prof.push(new Vector2(Math.sin(t * Math.PI) * 0.06 * (1 - 0.15 * t), (t - 0.5) * 0.11)); }
  const headG = new LatheGeometry(prof, 28).rotateZ(Math.PI / 2).scale(1, 0.55, 0.95);
  const head = new Mesh(headG, new MeshStandardMaterial({ color: '#141518', metalness: 0.35, roughness: 0.28 }));
  head.position.set(0.055, 0.0, 0.012);
  const face = new Mesh(new SphereGeometry(0.03, 16, 8).scale(1.7, 0.85, 0.25),
    new MeshStandardMaterial({ color: '#56595e', metalness: 0.9, roughness: 0.3 }));
  face.position.set(0.055, 0.0, -0.035);
  for (const m of [shaft, grip, hosel, head, face]) { m.castShadow = true; m.receiveShadow = true; club.add(m); }
  return club;
}

export function buildGolfer(url: string) {
  const root = new Group();
  root.name = 'golfer';
  const club = buildDriver();
  let mixer: AnimationMixer | null = null;
  let address: AnimationAction | null = null;
  let swing: AnimationAction | null = null;
  let rHand: Bone | null = null, lHand: Bone | null = null;
  let fitted = false;

  const ready = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url).then((g) => {
    const model = g.scene;
    model.traverse((o: Object3D) => {
      const m = o as Mesh;
      if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; }
      if ((o as Bone).isBone && o.name.replace(/[ _]/g, '') === 'Bip01RHand') rHand = o as Bone;
      if ((o as Bone).isBone && o.name.replace(/[ _]/g, '') === 'Bip01LHand') lHand = o as Bone;
    });
    root.add(model);
    mixer = new AnimationMixer(model);
    const clip = (n: string) => g.animations.find((a) => a.name === n)!;
    address = mixer.clipAction(clip('Address'));
    swing = mixer.clipAction(clip('Swing'));
    swing.clampWhenFinished = true;
    swing.repetitions = 1;
    address.play();
    mixer.update(0);
  });

  const a = new Vector3(), b = new Vector3(), up = new Vector3(0, 1, 0), q = new Quaternion();
  /**
   * Stand at address to `ball`, target along `dir`. The ball sits `reach` metres
   * in front of the stance centre; the club head rests just behind it.
   */
  const place = (ball: Vector3, dir: Vector3, groundY: number, reach = 0.86) => {
    const right = a.set(-dir.z, 0, dir.x); // camera right when looking down the line
    root.position.copy(ball).addScaledVector(right, -reach).setY(groundY);
    root.rotation.set(0, Math.atan2(dir.x, dir.z) - Math.PI / 2, 0); // local +X -> dir, +Z -> right
    root.updateMatrixWorld(true);
    if (!rHand || !lHand || !mixer) return;
    // (Re)fit the club at address: head behind the ball, shaft up through the hands.
    if (club.parent) club.parent.remove(club);
    root.parent?.add(club);
    const hands = a.setFromMatrixPosition(rHand.matrixWorld).add(b.setFromMatrixPosition(lHand.matrixWorld)).multiplyScalar(0.5);
    const headAt = new Vector3().copy(ball).addScaledVector(dir, -0.045).setY(groundY + 0.022);
    const shaftDir = new Vector3().subVectors(hands, headAt).normalize();
    club.position.copy(headAt);
    q.setFromUnitVectors(up, shaftDir);
    club.quaternion.copy(q);
    // Square the face to the target: spin about the shaft so the head's toe points away from the golfer.
    const toe = new Vector3(1, 0, 0).applyQuaternion(q);
    const wantToe = new Vector3().copy(right).negate().projectOnPlane(shaftDir).normalize();
    const spin = Math.atan2(new Vector3().crossVectors(toe, wantToe).dot(shaftDir), toe.dot(wantToe));
    club.rotateOnAxis(up, spin + Math.PI); // toe out, toward the ball's far side
    club.updateMatrixWorld(true);
    rHand.attach(club);
    fitted = true;
  };

  return {
    root, club, ready,
    place,
    get fitted() { return fitted; },
    /** Start the swing; resolves at impact (the frame the ball leaves). */
    swing(): Promise<void> {
      if (!swing || !address) return Promise.resolve();
      address.stop();
      swing.reset().play();
      return new Promise((r) => setTimeout(r, SWING.impact * 1000));
    },
    reset() { if (swing && address) { swing.stop(); address.play(); mixer?.update(0); } },
    update(dt: number) { mixer?.update(dt); },
  };
}
