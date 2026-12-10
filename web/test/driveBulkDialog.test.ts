import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '@/api';
import DriveBulkDialog from '@/components/DriveBulkDialog.vue';
import type { DriveBulkMail, DriveSuggestion } from '@/types';

const status = { configured: true, connected: true, email: 'ich@example.com', root: 'Mail-Studio', recentFolders: [] };

const suggestion = (uid: number): DriveSuggestion => ({
  subject: `Rechnung ${uid}`,
  from: 'Stadtwerke',
  folder: `Rechnungen/${uid}`,
  files: [
    { index: 0, name: `R-${uid}.pdf`, original: 'scan.pdf', size: 1000 },
    { index: 1, name: `AGB-${uid}.pdf`, original: 'agb.pdf', size: 500 },
  ],
  byClaude: true,
});

function open(mails: DriveBulkMail[]) {
  return mount(DriveBulkDialog, {
    props: { accountId: 'a1', folder: 'INBOX', mails },
    global: { stubs: { RouterLink: true } },
  });
}

describe('DriveBulkDialog', () => {
  afterEach(() => vi.restoreAllMocks());

  it('ueberspringt Mails ohne Anhang, speichert den Rest einzeln und meldet Fehler pro Mail', async () => {
    vi.spyOn(api, 'driveStatus').mockResolvedValue(status);
    const suggest = vi.spyOn(api, 'driveSuggest').mockImplementation((_a, _f, uid) => {
      // Mail 3: laut Liste mit Anhang, tatsaechlich nur eingebettete Bilder.
      if (uid === 3) return Promise.reject(new ApiError(400, 'Diese Mail hat keine Anhänge.'));
      return Promise.resolve(suggestion(uid));
    });
    const save = vi.spyOn(api, 'driveSave').mockImplementation((input) => {
      if (input.uid === 4) return Promise.reject(new ApiError(502, 'Google Drive nicht erreichbar.'));
      return Promise.resolve({
        folder: `Mail-Studio/${input.path}`,
        files: input.items.map((i) => ({
          ...i,
          id: `f${input.uid}-${i.index}`,
          webViewLink: 'https://drive.google.com/x',
        })),
      });
    });

    const wrapper = open([
      { uid: 1, subject: 'Mail 1', hasAttachments: true },
      { uid: 2, subject: 'Mail 2', hasAttachments: false },
      { uid: 3, subject: 'Mail 3', hasAttachments: true },
      { uid: 4, subject: '', hasAttachments: null },
    ]);
    await flushPromises();

    // Mail 2 wird gar nicht erst angefragt.
    expect(suggest.mock.calls.map((c) => c[2])).toEqual([1, 3, 4]);
    expect(wrapper.find('[data-test="drive-bulk-mail-1"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="drive-bulk-mail-3"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('2 markierte Mails ohne Anhang übersprungen');
    expect(wrapper.find('[data-test="drive-bulk-save"]').text()).toContain('4 Dateien speichern');

    // Eine Datei abwaehlen, Ordner aendern.
    const first = wrapper.find('[data-test="drive-bulk-mail-1"]');
    await first.findAll('input[type="checkbox"]')[1]!.setValue(false);
    await first.find('input[type="text"]').setValue('Belege/2026');
    await wrapper.find('[data-test="drive-bulk-save"]').trigger('click');
    await flushPromises();

    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[0]![0]).toEqual({
      accountId: 'a1',
      folder: 'INBOX',
      uid: 1,
      path: 'Belege/2026',
      items: [{ index: 0, name: 'R-1.pdf' }],
    });
    expect(wrapper.find('[data-test="drive-bulk-done"]').text()).toContain('1 Datei gespeichert');
    expect(wrapper.find('[data-test="drive-bulk-mail-4"]').text()).toContain('Google Drive nicht erreichbar.');
    expect(wrapper.find('[data-test="drive-bulk-save"]').text()).toContain('Erneut versuchen');

    await wrapper.find('button[aria-label="Schließen"]').trigger('click');
    expect(wrapper.emitted('close')![0]).toEqual([true]);
    wrapper.unmount();
  });

  it('ueberspringt bereits in Drive gespeicherte Mails und meldet jede neu gespeicherte', async () => {
    vi.spyOn(api, 'driveStatus').mockResolvedValue(status);
    const suggest = vi.spyOn(api, 'driveSuggest').mockImplementation((_a, _f, uid) => Promise.resolve(suggestion(uid)));
    vi.spyOn(api, 'driveSave').mockImplementation((input) =>
      Promise.resolve({
        folder: `Mail-Studio/${input.path}`,
        files: input.items.map((i) => ({ ...i, id: `f${i.index}`, webViewLink: 'https://drive.google.com/x' })),
      }),
    );
    const wrapper = open([
      { uid: 1, subject: 'Schon da', hasAttachments: true, driveSaved: true },
      { uid: 2, subject: 'Neu', hasAttachments: true, driveSaved: false },
    ]);
    await flushPromises();
    expect(suggest.mock.calls.map((c) => c[2])).toEqual([2]);
    expect(wrapper.find('[data-test="drive-bulk-already"]').text()).toContain('1 markierte Mail ist bereits in Drive');
    await wrapper.find('[data-test="drive-bulk-save"]').trigger('click');
    await flushPromises();
    expect(wrapper.emitted('saved')).toEqual([[2]]);
    wrapper.unmount();
  });

  it('meldet, wenn keine markierte Mail einen Anhang hat', async () => {
    vi.spyOn(api, 'driveStatus').mockResolvedValue(status);
    const suggest = vi.spyOn(api, 'driveSuggest');
    const wrapper = open([{ uid: 9, subject: 'Ohne', hasAttachments: false }]);
    await flushPromises();
    expect(suggest).not.toHaveBeenCalled();
    expect(wrapper.find('[data-test="drive-bulk-empty"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="drive-bulk-save"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });
});
