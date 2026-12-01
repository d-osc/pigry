import { expect, test } from '@playwright/test';
import { installBackend, openFixture } from './backend.mjs';

test('sidebar search filters menu items, Enter opens the first match', async ({ page }) => {
  await installBackend(page);
  await openFixture(page);
  const nav = page.locator('.nav-sidebar');
  const search = nav.getByRole('textbox', { name: 'Search the workspace menu' });
  await expect(nav.getByRole('button', { name: /Cherry Pick/ })).toBeVisible();

  await search.fill('cherry');
  await expect(nav.getByRole('button', { name: /Cherry Pick/ })).toBeVisible();
  await expect(nav.getByRole('button', { name: /Merge branch/ })).toHaveCount(0);
  await expect(nav.getByText('Local branches')).toHaveCount(0);

  // Branches, tags and stashes are not listed in the side bar, so they never match.
  await search.fill('graph-search');
  await expect(nav.getByText(/No match for/)).toBeVisible();

  await search.fill('zzz-no-such-thing');
  await expect(nav.getByText(/No match for/)).toBeVisible();

  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(nav.getByRole('button', { name: /Merge branch/ })).toBeVisible();

  await search.fill('compare');
  await search.press('Enter');
  await expect(nav.locator('.nav-item--active')).toContainText('Compare branch');
});

test('repository switcher searches saved names and paths and opens the first match', async ({ page }) => {
  await installBackend(page);
  await page.addInitScript(() => {
    localStorage.setItem('pigry:recent-repos', JSON.stringify([
      { name: 'Billing API', path: 'C:\\Projects\\billing-api' },
      { name: 'Portal', path: 'C:\\Archived Work\\portal' },
    ]));
  });
  await openFixture(page);
  const trigger = page.getByTitle('Switch repository', { exact: true });
  await trigger.click();
  const dropdown = page.getByRole('group', { name: 'Recent repositories' });
  const search = dropdown.getByRole('searchbox');
  await expect(search).toBeFocused();

  await search.fill('BILLING API');
  await expect(dropdown.getByRole('button', { name: /Billing API/ })).toBeVisible();
  await expect(dropdown.getByRole('button', { name: /Portal/ })).toHaveCount(0);

  await search.fill('no-such-repo');
  await expect(dropdown.getByRole('status')).toHaveText('No matching repositories');
  await expect(dropdown.getByRole('button', { name: /Open new repository/ })).toBeVisible();

  await search.press('Escape');
  await expect(dropdown).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(search).toHaveValue('');
  await search.fill('c:/archived work');
  await expect(dropdown.getByRole('button', { name: /Portal/ })).toBeVisible();
  await search.press('Enter');
  await expect(dropdown).toHaveCount(0);
  await expect.poll(() => page.evaluate(() =>
    window.testBackend.calls.findLast(({ cmd }) => cmd === 'open_repository')?.args.path,
  )).toBe('C:\\Archived Work\\portal');

  await trigger.click();
  await page.locator('.title-bar__brand').hover();
  await page.locator('.title-bar__brand').dispatchEvent('mousedown', { bubbles: true });
  await expect(dropdown).toHaveCount(0);
});
