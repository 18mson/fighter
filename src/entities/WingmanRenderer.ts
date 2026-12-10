import { projectPoint } from '../engine/Projection';
import type { WingmanDroneState } from '../sim/WingmanDrone';
import type { CameraState, RenderableItem, Vector3 } from '../types';

export class WingmanRenderer {
  collectRenderables(
    drones: readonly WingmanDroneState[],
    time: number,
    camera: CameraState,
    out: RenderableItem[],
    width: number,
    height: number,
    depthBuffer?: Float32Array
  ): void {
    const modelScale = 0.125;
    for (let i = 0; i < Math.min(2, drones.length); i++) {
      const drone = drones[i];
      const origin = drone.position;
      const yaw = drone.yaw;
      // Half the sim pitch: the voxel model reads better with a damped nose lift.
      const pitch = drone.pitch * 0.5;
      const cosPitch = Math.cos(pitch);
      const sinPitch = Math.sin(pitch);
      const worldPoint = (x: number, forward: number, z: number): Vector3 => {
        const rotatedForward = forward * cosPitch - (z - 5) * sinPitch;
        const rotatedZ = 5 + forward * sinPitch + (z - 5) * cosPitch;
        return {
          x: origin.x + Math.cos(yaw) * x * modelScale + Math.sin(yaw) * rotatedForward * modelScale,
          y: origin.y - Math.sin(yaw) * x * modelScale + Math.cos(yaw) * rotatedForward * modelScale,
          z: origin.z + rotatedZ * modelScale,
        };
      };
      const project = (x: number, forward: number, z: number) => {
        const p = projectPoint(worldPoint(x, forward, z), camera, { width, height });
        return { x: Math.round(p.screenX), y: Math.round(p.screenY), depth: p.depth, visible: p.visible, scale: p.scale };
      };
      const center = project(0, 0, 5);
      if (!center.visible) continue;
      const px = Math.min(width - 1, Math.max(0, center.x));
      const py = Math.min(height - 1, Math.max(0, center.y));
      if (depthBuffer && center.depth > depthBuffer[py * width + px] + 18) continue;

      const line = (
        ctx: CanvasRenderingContext2D,
        points: { x: number; y: number }[],
        color: string,
        lineWidth: number
      ): void => {
        ctx.beginPath();
        ctx.moveTo(points[0].x, points[0].y);
        for (let p = 1; p < points.length; p++) ctx.lineTo(points[p].x, points[p].y);
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
        ctx.lineCap = 'square';
        ctx.stroke();
      };
      const face = (ctx: CanvasRenderingContext2D, points: { x: number; y: number }[], color: string): void => {
        ctx.beginPath();
        ctx.moveTo(points[0].x, points[0].y);
        for (let p = 1; p < points.length; p++) ctx.lineTo(points[p].x, points[p].y);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
      };
      const box = (
        ctx: CanvasRenderingContext2D,
        x: number,
        forward: number,
        z: number,
        sx: number,
        sy: number,
        sz: number,
        top: string,
        aft: string,
        sideFace: string
      ): void => {
        const x0 = x - sx / 2;
        const x1 = x + sx / 2;
        const y0 = forward - sy / 2;
        const y1 = forward + sy / 2;
        const z0 = z;
        const z1 = z + sz;
        face(ctx, [project(x0, y0, z0), project(x1, y0, z0), project(x1, y0, z1), project(x0, y0, z1)], aft);
        face(ctx, [project(x1, y0, z0), project(x1, y1, z0), project(x1, y1, z1), project(x1, y0, z1)], sideFace);
        face(ctx, [project(x0, y0, z1), project(x1, y0, z1), project(x1, y1, z1), project(x0, y1, z1)], top);
      };

      out.push({
        depth: center.depth,
        draw: (ctx) => {
          const pixel = (x: number, forward: number, z: number, color: string): void => {
            const p = project(x, forward, z);
            ctx.fillStyle = color;
            ctx.fillRect(p.x, p.y, 1, 1);
          };
          const armWidth = Math.max(1, Math.round(center.scale * 4 * modelScale));
          const motorPoints: { point: { x: number; y: number; depth: number }; x: number; forward: number }[] = [];
          for (const x of [-1, 1]) {
            for (const forward of [-1, 1]) {
              const motor = project(x * 25, forward * 19, 3);
              motorPoints.push({ point: motor, x: x * 25, forward: forward * 19 });
              const joint = project(x * 11, forward * 8, 4);
              line(ctx, [joint, motor], '#171827', armWidth + 2);
              line(ctx, [joint, motor], '#343344', Math.max(1, armWidth - 1));
              ctx.fillStyle = '#d8d3e4';
              ctx.fillRect(joint.x - 1, joint.y - 1, 2, 2);
              pixel(x * 11, forward * 8, 5, '#f58227');
            }
          }

          box(ctx, 0, 0, 0, 16, 25, 5, '#484658', '#211f2d', '#302e3c');
          box(ctx, 0, 1, 4, 13, 22, 6, '#e7e2f1', '#aaa5bd', '#c8c3d5');
          box(ctx, 0, 8, 6, 8, 7, 3, '#d8d3e4', '#827e91', '#aaa5bb');

          const stripe = (x: number): void => {
            const stripeLine = [project(x, -7, 10), project(x, 9, 10)];
            line(ctx, stripeLine, '#f58227', Math.max(1, Math.round(center.scale * 2.4 * modelScale)));
          };
          stripe(-5);
          stripe(5);

          const cameraPanel = [project(-4, -3, 10), project(4, -3, 10), project(4, 4, 10), project(-4, 4, 10)];
          face(ctx, cameraPanel, '#292838');
          face(ctx, [project(-2, -1, 10.1), project(2, -1, 10.1), project(2, 2, 10.1), project(-2, 2, 10.1)], '#464457');
          const sensor = project(0, 0, 10.2);
          ctx.fillStyle = '#4fc7f2';
          ctx.fillRect(sensor.x, sensor.y, 1, 1);

          face(ctx, [project(-2, -9, 10.1), project(2, -9, 10.1), project(2, -5, 10.1), project(-2, -5, 10.1)], '#4b495d');
          pixel(-1, -7, 10.2, '#f58227');
          for (const x of [-1, 1]) {
            pixel(x * 4, 1, 10.1, '#858195');
            pixel(x * 4, 3, 10.1, '#625f72');
          }

          for (const { point: motor, x, forward } of motorPoints) {
            const s = Math.max(1, Math.round(center.scale * 6 * modelScale));
            ctx.fillStyle = '#302d3d';
            ctx.fillRect(motor.x - s, motor.y - s, s * 2, s * 2);
            ctx.fillStyle = '#c8c2d7';
            ctx.fillRect(motor.x - Math.max(1, s >> 1), motor.y - Math.max(1, s >> 1), Math.max(2, s), Math.max(2, s));
            ctx.fillStyle = '#f58227';
            ctx.fillRect(motor.x + s, motor.y - 1, 1, 1);
            ctx.fillStyle = '#4fc7f2';
            ctx.fillRect(motor.x, motor.y, 1, 1);

            const rotor = time * 10 + x * 0.07;
            const bladeX = 6 * Math.cos(rotor);
            const bladeForward = 6 * Math.sin(rotor);
            const bladeA = project(x + bladeX, forward + bladeForward, 10);
            const bladeB = project(x - bladeX, forward - bladeForward, 10);
            line(ctx, [bladeA, bladeB], '#282633', Math.max(1, Math.round(center.scale * 2.6 * modelScale)));
          }
        },
      });
    }
  }
}
