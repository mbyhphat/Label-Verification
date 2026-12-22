import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { api, installApi, user } from './workspace-api.mjs'

const samples = Array.from({ length: 103 }, (_, i) => ({
  source_text: 'Valve A inspected on line ' + (i + 1) + '.',
  language: 'en',
  privacy_mask: [{ label: 'EQUIPMENT_IDENTIFIER', start: 0, end: 7, value: 'Valve A' }],
}))

test('Import, page through samples, edit, complete, lock and export', async t => {
  process.env.VITE_SUPABASE_URL = api
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'test'
  const server = await createServer({ envDir: false, server: { host: '127.0.0.1', hmr: false } })
  t.after(() => server.close())
  await server.listen()
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  const { calls, errors, importAnotherDataset } = await installApi(page, t)
  const button = name => page.getByRole('button', { name, exact: true })
  const link = name => page.getByRole('link', { name, exact: true }).click()
  const text = value => page.getByText(value, { exact: true })
  const queueReads = () => calls.filter(key => key === 'list_samples').length
  const pages = page.getByRole('navigation', { name: 'Quick page navigation' })

  await page.goto(server.resolvedUrls.local[0])
  await page.locator('#email').fill(user.email)
  await page.locator('#password').fill('test-password')
  await page.locator('form button[type=submit]').click()
  await link('Imports')
  const picker = page.getByLabel('Training JSON')
  const upload = rows => picker.setInputFiles({
    name: 'training.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(rows)),
  })
  await upload([{}])
  await page.getByRole('alert').waitFor()
  await upload(samples)
  await text('103 samples').waitFor()
  await button('Import dataset').click()
  await link('Open dataset')
  await text('Top labels').waitFor()

  const review = await page.getByRole('link', { name: 'Review', exact: true }).getAttribute('href')
  await page.goto(new URL(review.split('?')[0], page.url()).href)
  await text('#00001').waitFor()
  await importAnotherDataset(samples[0])
  await button('Refresh workspace').click()
  await page.getByRole('option', { name: 'New dataset' }).waitFor({ state: 'attached' })
  assert.equal(await page.getByLabel('Dataset', { exact: true }).locator('option:checked').innerText(), 'training')

  await pages.getByLabel('Next page').click()
  await text('#00051').waitFor()
  await pages.getByLabel('Next page').click()
  await text('#00103').waitFor()
  await pages.getByLabel('Previous page').click()
  await text('#00051').waitFor()
  await pages.getByLabel('Previous page').click()
  await text('#00001').click()
  await button('Remove tag 1').click()
  await page.keyboard.press('?')
  await page.getByRole('dialog', { name: 'Keyboard shortcuts' }).waitFor()
  await page.keyboard.press('Control+Enter')
  await page.keyboard.press('Escape')
  await button('Undo').click()
  assert.equal(await page.getByRole('article').getByRole('button', { name: /EQUIPMENT_IDENTIFIER/ }).count(), 1)
  await button('Remove tag 1').click()
  const prompt = page.waitForEvent('dialog').then(async dialog => {
    await dialog.dismiss()
    assert.match(dialog.message(), /Discard unsaved changes/)
  })
  await Promise.all([prompt, button('Close sample').click()])
  await page.getByText(/Unsaved changes/).waitFor()
  const before = queueReads()
  await page.keyboard.press('Control+Enter')
  await text('Sample #00002').waitFor()
  assert.equal(queueReads(), before)
  await page.setViewportSize({ width: 360, height: 760 })
  assert.ok(await page.locator('.sample-dialog').evaluate(el => el.scrollWidth <= el.clientWidth))
  await page.route('**/rpc/save_sample', route => route.fulfill({
    status: 503, headers: { 'access-control-allow-origin': '*' }, json: { message: 'Offline' },
  }), { times: 1 })
  await button('Remove tag 1').click()
  await button('Save draft').click()
  await text('Offline').waitFor()
  assert.equal(await button('Remove tag 1').count(), 0)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await button('Save draft').click()
  await text('#00002 saved as draft.').waitFor()
  await page.setViewportSize({ width: 1280, height: 800 })
  await text('#00001').click()
  await button('Approve & lock').click()
  await text('#00001 approved and locked.').waitFor()

  await link('Exports')
  const [download] = await Promise.all([page.waitForEvent('download'), button('Create & download').click()])
  assert.equal(download.suggestedFilename(), 'output_train_format.json')
  assert.deepEqual(JSON.parse(await readFile(await download.path(), 'utf8')), [{ ...samples[0], privacy_mask: [] }])
  assert.deepEqual(errors, [])
})
