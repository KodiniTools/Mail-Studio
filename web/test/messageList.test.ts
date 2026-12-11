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

  it('im Papierkorb: endgueltig loeschen und Papierkorb leeren erst nach Rueckfrage', async () => {
    const mail = useMailStore();
    mail.folder = 'Trash';
    mail.items = [item(1), item(2)];
    mail.folders = [{ path: 'Trash', name: 'Trash', specialUse: '\\Trash', selectable: true, total: 2, unseen: 0 }];
    const del = vi.spyOn(mail, 'bulkDelete').mockResolvedValue(true);
    const empty = vi.spyOn(mail, 'emptyTrash').mockResolvedValue(true);
    const wrapper = mount(MessageList);

    // Ohne Auswahl: „Papierkorb leeren“, abbrechen loescht nichts.
    await wrapper.find('[data-test="empty-trash"]').trigger('click');
    expect(wrapper.find('[data-test="confirm-delete"]').text()).toContain('Alle 2 Nachrichten');
    await wrapper.find('[data-test="confirm-delete"] .btn').trigger('click');
    expect(wrapper.find('[data-test="confirm-delete"]').exists()).toBe(false);
    expect(empty).not.toHaveBeenCalled();
    await wrapper.find('[data-test="empty-trash"]').trigger('click');
    await wrapper.find('[data-test="confirm-delete-ok"]').trigger('click');
    expect(empty).toHaveBeenCalledTimes(1);

    // Mit Auswahl: „Endgültig löschen“ mit Anzahl in der Rueckfrage.
    await wrapper.findAll('[data-test="select-row"]')[0]!.setValue(true);
    expect(wrapper.find('[data-test="empty-trash"]').exists()).toBe(false);
    await wrapper.find('[data-test="bulk-delete"]').trigger('click');
    expect(del).not.toHaveBeenCalled();
    expect(wrapper.find('[data-test="confirm-delete"]').text()).toContain('1 Nachricht endgültig löschen?');
    await wrapper.find('[data-test="confirm-delete-ok"]').trigger('click');
    expect(del).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('in Drive gespeicherte Mails sind gruen hinterlegt; markDriveSaved faerbt sofort', async () => {
    const mail = useMailStore();
    mail.items = [{ ...item(1), driveSaved: true }, item(2)];
    const wrapper = mount(MessageList);
    const rows = () => wrapper.findAll('li');
    expect(rows()[0]!.classes()).toContain('drive-saved');
    expect(rows()[0]!.find('[aria-label="Anhänge in Drive gespeichert"]').exists()).toBe(true);
    expect(rows()[1]!.classes()).not.toContain('drive-saved');
    mail.markDriveSaved([2]);
    await wrapper.vm.$nextTick();
    expect(rows()[1]!.classes()).toContain('drive-saved');
  });

  it('ausserhalb des Papierkorbs gibt es kein endgueltiges Loeschen', async () => {
    const mail = useMailStore();
    mail.items = [item(1)];
    mail.folders = [{ path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox', selectable: true, total: 1, unseen: 0 }];
    const wrapper = mount(MessageList);
    await wrapper.find('[data-test="select-all"]').setValue(true);
    expect(wrapper.find('[data-test="bulk-delete"]').exists()).toBe(false);
    expect(wrapper.find('[data-test="empty-trash"]').exists()).toBe(false);
    expect(await mail.bulkDelete()).toBe(false);
  });
});
