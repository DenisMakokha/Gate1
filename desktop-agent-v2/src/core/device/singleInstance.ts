// One running instance of the agent (04, section 2). A second launch brings the first one
// to the front instead of starting a second engine over the same folders and files.

export type SingleInstanceApp = {
  requestSingleInstanceLock(): boolean;
  on(event: 'second-instance', listener: () => void): unknown;
  quit(): unknown;
};

/**
 * Claims the single instance. True for the one that runs; false for a later launch, which is
 * asked to quit after the first is brought forward.
 */
export function claimSingleInstance(app: SingleInstanceApp, bringForward: () => void): boolean {
  if (!app.requestSingleInstanceLock()) {
    void app.quit();

    return false;
  }

  app.on('second-instance', bringForward);

  return true;
}
