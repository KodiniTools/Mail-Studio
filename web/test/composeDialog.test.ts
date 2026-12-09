import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ComposeDialog from '@/components/ComposeDialog.vue';
import type { ComposeDraft } from '@/types';

const draft = (patch: Partial<ComposeDraft>): ComposeDraft => ({
  mode: 'new',
  accountId: 'a1',
  to: '',
  cc: '',
  bcc: '',
  subject: 'Betreff',
  text: 'Hallo',
  quoted: '',
  originalAttachments: [],
  forwardAttachments: false,
  styled: false,
  ...patch,
});

describe('ComposeDialog: Meldungen beim Senden', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.stubGlobal('fetch', vi.fn());
  });
  afterEach(() => vi.unstubAllGlobals());

  it('zeigt eine ungueltige Adresse ausserhalb des Scrollbereichs und sendet nicht', async () => {
    const wrapper = mount(ComposeDialog, { props: { draft: draft({ to: 'kodinitoolskodinitools.com' }) } });
    await wrapper.find('form').trigger('submit');

    const notices = wrapper.find('[data-test="compose-notices"]');
    expect(notices.exists()).toBe(true);
    expect(notices.text()).toContain('Ungültige Adresse: kodinitoolskodinitools.com');
    expect(notices.element.closest('.overflow-y-auto')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('meldet offene Platzhalter sichtbar', async () => {
    const wrapper = mount(ComposeDialog, {
      props: { draft: draft({ to: 'a@b.ch', subject: 'Offerte {{Nummer}}' }) },
    });
    await wrapper.find('form').trigger('submit');
    expect(wrapper.find('[data-test="compose-notices"]').text()).toContain('{{Nummer}}');
    expect(fetch).not.toHaveBeenCalled();
  });
});
