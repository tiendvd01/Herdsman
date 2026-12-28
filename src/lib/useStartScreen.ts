import { useEffect } from 'react';
import { useReduceInterfaceMotion } from './interfaceMotion';
import { useProjects, useSessionList } from './queries';

/** Takes the start screen of index.html away once the projects and their sessions are read, or cannot be read. */
export function useStartScreen() {
  const reduced = useReduceInterfaceMotion();
  // Not isPending, which stays while a query waits for the network.
  const projects = useProjects().isLoading;
  const sessions = useSessionList().isLoading;
  const loading = projects || sessions;
  useEffect(() => {
    const screen = document.getElementById('start-screen');
    if (loading || !screen) return;
    screen.style.pointerEvents = 'none';
    screen.dataset.leaves = '';
    void screen.animate([{ opacity: 1 }, { opacity: 0 }], { duration: reduced ? 0 : 200, easing: 'ease-out', fill: 'forwards' })
      .finished.then(() => screen.remove());
  }, [loading, reduced]);
}
