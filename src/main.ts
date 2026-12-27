import './style.css';
import { Engine } from './core/Engine.ts';

async function bootstrap(): Promise<void> {
  const container = document.querySelector<HTMLElement>('#app');
  if (!container) {
    throw new Error('Missing #app container');
  }

  const engine = await Engine.create(container);
  engine.start();

  window.addEventListener('beforeunload', () => {
    engine.dispose();
  });
}

bootstrap().catch((error: unknown) => {
  console.error('Failed to start MotoPhysics:', error);
});
