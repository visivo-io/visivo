/**
 * Onboarding state for the project the sandbox serves. It is kept per project
 * (`onboardingState.js`), so the key needs the project's scope.
 */
const storageKey = async page => {
  const handle = await page.waitForFunction(() => {
    const project = window.useStore?.getState().project;
    return project?.project_file_path || project?.id;
  });
  return `visivo.onboarding.v1:${await handle.jsonValue()}`;
};

export async function seedOnboarding(page, state) {
  const key = await storageKey(page);
  await page.evaluate(([k, value]) => window.localStorage.setItem(k, value), [
    key,
    JSON.stringify(state),
  ]);
}

export async function readOnboarding(page) {
  const key = await storageKey(page);
  return page.evaluate(k => JSON.parse(window.localStorage.getItem(k) || '{}'), key);
}
