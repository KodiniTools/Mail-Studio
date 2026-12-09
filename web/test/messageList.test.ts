import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MessageList from '@/components/MessageList.vue';
import { useMailStore } from '@/stores/mail';
import type { MessageSummary } from '@/types';

const item = (uid: number): MessageSummary => ({
  uid,
  subject: `Mail ${uid}`,
  from: null,
  to: [],
  date: null,
  seen: true,
  flagged: false,
  answered: false,
  hasAttachments: false,
  size: 1,
});

describe('MessageList: Mehrfachauswahl', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.stubGlobal('fetch', vi.fn());
  });
  afterEach(() => vi.unstubAllGlobals());

  it('Haken setzen markiert, ohne die Mail zu oeffnen; Aktionen erscheinen erst mit Auswahl', async () => {
    const mail = useMailStore();
    mail.items = [item(1), item(2)];
    mail.folders = [
      { path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox', selectable: true, total: 2, unseen: 0 },
      { path: 'Archiv', name: 'Archiv', specialUse: null, selectable: true, total: 0, unseen: 0 },
    ];
    const open = vi.spyOn(mail, 'openMessage').mockResolvedValue();
    const wrapper = mount(MessageList);

    expect(wrapper.find('[data-test="bulk-trash"]').exists()).toBe(false);
    await wrapper.findAll('[data-test="select-row"]')[1]!.setValue(true);
    expect([...mail.selection]).toEqual([2]);
    expect(open).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('1 ausgewählt');
    expect(wrapper.find('[data-test="bulk-trash"]').exists()).toBe(true);
    const targets = wrapper.findAll('[data-test="bulk-move"] option').map((o) => o.text());
    expect(targets).toContain('Archiv');
    expect(targets).toHaveLength(2);
  });

  it('im Papierkorb gibt es nur Verschieben, kein erneutes Loeschen', async () => {
    const mail = useMailStore();
    mail.folder = 'Trash';
    mail.items = [item(1)];
    mail.folders = [{ path: 'Trash', name: 'Trash', specialUse: '\\Trash', selectable: true, total: 1, unseen: 0 }];
    const wrapper = mount(MessageList);
    await wrapper.find('[data-test="select-all"]').setValue(true);
    expect(mail.selectedCount).toBe(1);
    expect(wrapper.find('[data-test="bulk-trash"]').exists()).toBe(false);
    expect(wrapper.find('[data-test="bulk-move"]').exists()).toBe(true);
  });
});
