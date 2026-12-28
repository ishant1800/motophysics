import './style.css';
import { Engine } from './core/Engine.ts';
import { getLevelById, LEVELS } from './physics/Levels.ts';

async function bootstrap(): Promise<void> {
  const container = document.querySelector<HTMLElement>('#app');
  if (!container) {
    throw new Error('Missing #app container');
  }

  const levelParam = new URLSearchParams(window.location.search).get('level');
  const level = getLevelById(levelParam);
  const engine = await Engine.create(container, level, LEVELS);
  engine.start();

  window.addEventListener('beforeunload', () => {
    engine.dispose();
  });
}

bootstrap().catch((error: unknown) => {
  console.error('Failed to start MotoPhysics:', error);
});
