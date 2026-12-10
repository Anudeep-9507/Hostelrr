import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ROUTES } from '../routes/routes';
import { toast } from 'sonner';
import {
  Save,
  Bell,
  User,
  Lock,
  HelpCircle,
  LogOut,
  Check,
  Loader2,
  Home,
  LayoutGrid,
  CreditCard,
  ShieldCheck,
  ChevronRight,
  Download,
  Building2,
  Smartphone,
  Mail,
  CircleHelp,
  Edit,
  X,
  Phone,
  Plus,
  Trash2,
  Users,
  Maximize2,
  Minimize2,
  Layers,
  DoorOpen,
  BedDouble,
  QrCode,
  Link2,
  Eye,
  EyeOff,
  Settings2,
  ChevronDown,
  Upload,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useApp } from '../context/AppContext';
import { supabase } from '../supabaseClient';
import { logoutCurrentSession } from '../lib/logout';
import { downloadFile } from '../lib/downloadFile';
import { cn, getNamesFromIds } from '../lib/utils';
import { DEFAULT_RENT_REMINDER_TEMPLATE, getEditableReminderTemplate, getReminderSignature } from '../lib/reminderTemplate';
import TemplateEditor from '../components/TemplateEditor';
import NativePushSettings from '../components/NativePushSettings';
import { validateUpiAccounts, type UpiAccount } from '../lib/upiPaymentLinkRules';
import { deleteHostelUpiQr, getUpiQrPublicUrl, uploadHostelUpiQr } from '../lib/upiQr';
import PropertyResidentsList from '../components/PropertyResidentsList';
import type { HostelJoinPolicy } from '../lib/joinTerms';

type SettingsTab = 'hostel' | 'layout' | 'reminders' | 'notifications' | 'security' | 'support';

const TABS: Array<{ id: SettingsTab; label: string; icon: typeof Home }> = [
  { id: 'hostel', label: 'Hostel profile', icon: Home },
  { id: 'layout', label: 'Property layout', icon: LayoutGrid },
  { id: 'reminders', label: 'Reminders', icon: Bell },
  { id: 'notifications', label: 'Push notifications', icon: Smartphone },
  { id: 'security', label: 'Security', icon: Lock },
  { id: 'support', label: 'Data & support', icon: HelpCircle },
];

const fieldClassName =
  'w-full rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-sm font-medium text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-[#155dfc] focus:bg-white focus:ring-4 focus:ring-[#155dfc]/15';

function SectionHeader({ icon: Icon, eyebrow, title, description }: {
  icon: typeof Home;
  eyebrow: string;
  title: string;
  description: string;
}) {
  return (
    <div className="flex items-start gap-4 border-b border-slate-100 px-5 py-5 sm:px-7">
      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#155dfc]/10 text-[#155dfc]">
        <Icon size={20} strokeWidth={2.2} />
      </div>
      <div>
        <p className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-[#155dfc]">{eyebrow}</p>
        <h2 className="mt-1 text-lg font-extrabold tracking-tight text-slate-900">{title}</h2>
        <p className="mt-1 text-sm leading-6 text-slate-500">{description}</p>
      </div>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-2">
      <span className="flex items-center justify-between gap-3 text-xs font-extrabold uppercase tracking-[0.08em] text-slate-500">
        <span>{label}</span>
        {hint && <span className="normal-case tracking-normal text-slate-400">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

export default function Settings() {
  const navigate = useNavigate();
  const { hostelProfile, updateHostelProfile, showBedLayout, setShowBedLayout, session, residents, pastResidents, joinRequests, floors, openSupportModal, sharingRentMap, updateRoomSetup, syncStateWithDb, addRoom, deleteRoom } = useApp();
  const [activeTab, setActiveTab] = useState<SettingsTab>('hostel');
  const [propertyLayoutTab, setPropertyLayoutTab] = useState<'rooms' | 'residents'>('rooms');
  const [reminderTab, setReminderTab] = useState<'upi-links' | 'qr'>('upi-links');
  const [visibleUpiIds, setVisibleUpiIds] = useState<Record<number, boolean>>({});
  const [isLayoutFullscreen, setIsLayoutFullscreen] = useState(false);
  const [useLayoutFullscreenFallback, setUseLayoutFullscreenFallback] = useState(false);
  const propertyLayoutRef = useRef<HTMLDivElement>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isHostelDetailsDirty, setIsHostelDetailsDirty] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [isCurrentPasswordVerified, setIsCurrentPasswordVerified] = useState(false);
  const [isVerifyingPassword, setIsVerifyingPassword] = useState(false);
  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const [reminderTemplate, setReminderTemplate] = useState(DEFAULT_RENT_REMINDER_TEMPLATE);
  const [isEditingTemplate, setIsEditingTemplate] = useState(false);
  const [templateBeforeEdit, setTemplateBeforeEdit] = useState('');
  const [upiPaymentLinksEnabled, setUpiPaymentLinksEnabled] = useState(false);
  const [upiAccounts, setUpiAccounts] = useState<UpiAccount[]>([]);
  const [upiQrEnabled, setUpiQrEnabled] = useState(false);
  const [isUploadingUpiQr, setIsUploadingUpiQr] = useState(false);
  const [isQrMenuOpen, setIsQrMenuOpen] = useState(false);
  const upiQrInputRef = useRef<HTMLInputElement>(null);
  const qrMenuRef = useRef<HTMLDivElement>(null);
  const [roomEdits, setRoomEdits] = useState<Record<string, { number: string; sharing: number }>>({});
  const [newRoomDrafts, setNewRoomDrafts] = useState<Record<string, Array<{ id: string; number: string; sharing: number }>>>({});
  const [deletedRoomIds, setDeletedRoomIds] = useState<Set<string>>(() => new Set());
  const [savingFloorId, setSavingFloorId] = useState<string | null>(null);
  const [expandedFloorId, setExpandedFloorId] = useState<string | null>(null);
  const [joinPolicyForm, setJoinPolicyForm] = useState<HostelJoinPolicy[]>([]);
  const [isPolicyEditing, setIsPolicyEditing] = useState(false);

  useEffect(() => {
    const updateFullscreenState = () => setIsLayoutFullscreen(document.fullscreenElement === propertyLayoutRef.current);
    document.addEventListener('fullscreenchange', updateFullscreenState);
    return () => document.removeEventListener('fullscreenchange', updateFullscreenState);
  }, []);

  useEffect(() => {
    if (!isQrMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (qrMenuRef.current && !qrMenuRef.current.contains(event.target as Node)) setIsQrMenuOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsQrMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isQrMenuOpen]);

  const togglePropertyLayoutFullscreen = async () => {
    if (isLayoutFullscreen || useLayoutFullscreenFallback) {
      if (document.fullscreenElement === propertyLayoutRef.current) await document.exitFullscreen();
      else setUseLayoutFullscreenFallback(false);
      return;
    }
    const element = propertyLayoutRef.current;
    if (element?.requestFullscreen) {
      try {
        await element.requestFullscreen();
      } catch {
        setUseLayoutFullscreenFallback(true);
      }
    } else {
      setUseLayoutFullscreenFallback(true);
    }
  };

  const saveFloorEdits = async (floorId: string) => {
    const floor = floors.find(item => item.id === floorId);
    if (!floor) return;
    const removedIds = new Set([...deletedRoomIds].filter(id => floor.rooms.some(room => room.id === id)));
    const additions = newRoomDrafts[floorId] || [];
    const edits = floor.rooms.filter(room => !removedIds.has(room.id)).map(room => ({
      room,
      edit: roomEdits[room.id] || { number: room.number, sharing: room.beds.length },
    })).filter(({ room, edit }) => edit.number.trim() !== room.number || edit.sharing !== room.beds.length);
    if (!edits.length && !additions.length && !removedIds.size) return;

    const finalNames = [
      ...floor.rooms.filter(room => !removedIds.has(room.id)).map(room => roomEdits[room.id]?.number ?? room.number),
      ...additions.map(room => room.number),
    ];
    const otherFloorNames = floors.filter(item => item.id !== floorId).flatMap(item => item.rooms
      .filter(room => !deletedRoomIds.has(room.id)).map(room => room.number.trim().toLowerCase()));
    const normalizedNames = finalNames.map(number => number.trim().toLowerCase());
    if (normalizedNames.some(name => !name)) {
      toast.error('Enter a name for every room.');
      return;
    }
    if (additions.some(room => !Number.isInteger(room.sharing) || room.sharing < 1)) {
      toast.error('Choose a sharing type for every new room.');
      return;
    }
    if (new Set([...otherFloorNames, ...normalizedNames]).size !== otherFloorNames.length + normalizedNames.length) {
      toast.error('Room names must be unique across floors.');
      return;
    }
    for (const { room, edit } of edits) {
      const number = edit.number.trim();
      if (!number) {
        toast.error('Enter a room name.');
        return;
      }
    }

    setSavingFloorId(floorId);
    try {
      for (const roomId of removedIds) {
        const removed = await deleteRoom(floorId, roomId);
        if (!removed) return;
      }
      for (const { room, edit } of edits) {
        const saved = await updateRoomSetup(floorId, room.id, edit.sharing, room.baseRent || 0, edit.number.trim(), room.layoutId, true);
        if (!saved) return;
      }
      for (const room of additions) {
        const added = await addRoom(floorId, { number: room.number.trim(), numBeds: room.sharing });
        if (!added) return;
      }
      setDeletedRoomIds(current => new Set([...current].filter(id => !removedIds.has(id))));
      setNewRoomDrafts(current => ({ ...current, [floorId]: [] }));
      await syncStateWithDb();
      toast.success(`${floor.name} rooms saved.`);
    } finally {
      setSavingFloorId(null);
    }
  };

  const addRoomDraft = (floorId: string) => {
    setNewRoomDrafts(current => ({
      ...current,
      [floorId]: [...(current[floorId] || []), { id: `new-${Date.now()}-${Math.random()}`, number: '', sharing: 0 }],
    }));
  };

  const onboardingRaw = localStorage.getItem('hostelrr_onboarding_data');
  const onboardingData = onboardingRaw ? JSON.parse(onboardingRaw) : null;
  const numFloors = onboardingData?.numFloors || 3;
  const numRooms = onboardingData?.numRooms || 12;
  const numBeds = onboardingData?.numBeds || 36;
  const configuredSharingTypes = Array.isArray(onboardingData?.sharingConfigs)
    ? onboardingData.sharingConfigs.map((item: any) => Number(item?.sharing)).filter((value: number) => Number.isFinite(value) && value > 0)
    : [];

  useEffect(() => {
    setReminderTemplate(getEditableReminderTemplate(hostelProfile?.reminderTemplate || DEFAULT_RENT_REMINDER_TEMPLATE));
    setUpiPaymentLinksEnabled(hostelProfile?.upiPaymentLinksEnabled === true);
    setUpiQrEnabled(hostelProfile?.upiQrEnabled === true);
    setUpiAccounts(Array.isArray(hostelProfile?.upiAccounts) ? hostelProfile.upiAccounts.map((account: any) => ({
      upiId: String(account?.upiId || ''),
      displayName: String(account?.displayName || ''),
      isPrimary: account?.isPrimary === true,
    })) : []);
  }, [hostelProfile?.id, hostelProfile?.reminderTemplate, hostelProfile?.upiPaymentLinksEnabled, hostelProfile?.upiAccounts, hostelProfile?.upiQrEnabled]);

  useEffect(() => {
    const policies = Array.isArray(hostelProfile?.joinTermsPolicies) ? hostelProfile.joinTermsPolicies : [];
    setJoinPolicyForm(policies.map((policy: any) => ({ title: String(policy?.title || ''), description: String(policy?.description || '') })));
  }, [hostelProfile?.id, hostelProfile?.joinTermsPolicies]);

  useEffect(() => {
    setIsHostelDetailsDirty(false);
  }, [
    hostelProfile?.id,
    hostelProfile?.hostelName,
    hostelProfile?.ownerName,
    hostelProfile?.phone,
    hostelProfile?.city,
    hostelProfile?.state,
    hostelProfile?.country,
    hostelProfile?.pincode,
  ]);

  const normalizePhone = (value: FormDataEntryValue | null) => {
    const digits = String(value ?? '').replace(/\D/g, '');
    return digits.length > 10 ? digits.slice(-10) : digits;
  };

  const normalizeUpiAccounts = (accounts: UpiAccount[]) => accounts.map(account => ({
    upiId: account.upiId.trim(),
    displayName: account.displayName.trim(),
    isPrimary: account.isPrimary,
  }));
  const savedUpiAccounts: UpiAccount[] = Array.isArray(hostelProfile?.upiAccounts)
    ? hostelProfile.upiAccounts.map((account: any) => ({
      upiId: String(account?.upiId || ''),
      displayName: String(account?.displayName || ''),
      isPrimary: account?.isPrimary === true,
    }))
    : [];
  const hasUpiSettingsChanges = upiPaymentLinksEnabled !== (hostelProfile?.upiPaymentLinksEnabled === true)
    || upiQrEnabled !== (hostelProfile?.upiQrEnabled === true)
    || JSON.stringify(normalizeUpiAccounts(upiAccounts)) !== JSON.stringify(normalizeUpiAccounts(savedUpiAccounts));
  const hasReminderTemplateChanges = reminderTemplate.trimEnd() !== templateBeforeEdit.trimEnd();
  const savedJoinPolicyForm: HostelJoinPolicy[] = Array.isArray(hostelProfile?.joinTermsPolicies)
    ? hostelProfile.joinTermsPolicies.map((policy: any) => ({ title: String(policy?.title || ''), description: String(policy?.description || '') }))
    : [];
  const hasJoinPolicyChanges = JSON.stringify(joinPolicyForm) !== JSON.stringify(savedJoinPolicyForm);

  const handleCancelJoinPolicyEdit = () => {
    setJoinPolicyForm(savedJoinPolicyForm);
    setIsPolicyEditing(false);
  };

  const handleSaveJoinPolicies = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSaving || !hasJoinPolicyChanges || !hostelProfile) return;
    const hasIncompletePolicy = joinPolicyForm.some(policy => !policy.title.trim() || !policy.description.trim());
    if (hasIncompletePolicy) {
      toast.error('Add both a title and description for each policy.');
      return;
    }
    const policies = joinPolicyForm
      .map(policy => ({ title: policy.title.trim(), description: policy.description.trim() }))
      .filter(policy => policy.title && policy.description);
    setIsSaving(true);
    try {
      await updateHostelProfile({ ...hostelProfile, joinTermsPolicies: policies });
      setIsPolicyEditing(false);
      toast.success('Accommodation terms and policies saved.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save accommodation policies.');
    } finally {
      setIsSaving(false);
    }
  };

  const hasHostelDetailsChanges = (form: HTMLFormElement) => {
    const formData = new FormData(form);
    return normalizePhone(formData.get('phone')) !== inputPhone(hostelProfile?.phone)
      || String(formData.get('city') || '') !== String(hostelProfile?.city || '')
      || String(formData.get('state') || '') !== String(hostelProfile?.state || '')
      || String(formData.get('country') || '') !== String(hostelProfile?.country || 'India')
      || String(formData.get('pincode') || '') !== String(hostelProfile?.pincode || '');
  };

  const handleSaveHostelDetails = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isSaving || !hasHostelDetailsChanges(e.currentTarget)) return;
    setIsSaving(true);
    const formData = new FormData(e.currentTarget);
    updateHostelProfile({
      ...hostelProfile,
      phone: normalizePhone(formData.get('phone')),
      city: formData.get('city'),
      state: formData.get('state'),
      country: formData.get('country'),
      pincode: formData.get('pincode'),
    });
    setTimeout(() => {
      setIsSaving(false);
      setIsHostelDetailsDirty(false);
      toast.success('Hostel details saved', { duration: 3000 });
    }, 800);
  };

  const handleSaveReminderSettings = async () => {
    if (isSaving || !hasReminderTemplateChanges) return false;
    setIsSaving(true);
    try {
      const signature = getReminderSignature(hostelProfile?.reminderTemplate);
      await updateHostelProfile({ ...hostelProfile, reminderTemplate: `${reminderTemplate.trimEnd()}\n\n${signature}` });
      toast.success('Reminder template saved for this hostel');
      setIsEditingTemplate(false);
      return true;
    } catch (error) {
      console.error('Failed to save reminder template:', error);
      toast.error('Failed to save reminder template');
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  const toggleUpiIdVisibility = (index: number) => {
    setVisibleUpiIds(current => ({ ...current, [index]: !current[index] }));
  };

  const addUpiAccount = () => {
    setUpiAccounts(current => [...current, { upiId: '', displayName: '', isPrimary: current.length === 0 }]);
    setVisibleUpiIds(current => ({ ...current, [upiAccounts.length]: true }));
  };

  const removeUpiAccount = (index: number) => {
    setUpiAccounts(current => {
      const remaining = current.filter((_, i) => i !== index);
      if (current[index]?.isPrimary && remaining.length) remaining[0] = { ...remaining[0], isPrimary: true };
      return remaining;
    });
    setVisibleUpiIds({});
  };

  const handleSaveUpiSettings = async () => {
    if (isSaving || !hasUpiSettingsChanges) return;
    const accounts = normalizeUpiAccounts(upiAccounts);
    if (upiPaymentLinksEnabled && accounts.length === 0) {
      toast.error('Add a UPI ID before enabling payment links.');
      return;
    }
    if (upiQrEnabled && !hostelProfile?.upiQrImagePath) {
      toast.error('Upload a UPI QR image before enabling QR reminders.');
      return;
    }
    const validationError = validateUpiAccounts(accounts);
    if (validationError) {
      toast.error(validationError);
      return;
    }
    setIsSaving(true);
    try {
      await updateHostelProfile({
        ...hostelProfile,
        upiPaymentLinksEnabled,
        upiAccounts: accounts,
        upiQrEnabled,
      });
      toast.success('UPI payment settings saved.');
    } catch (error) {
      console.error('Failed to save UPI payment link settings:', error);
      toast.error('Failed to save UPI payment link settings.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleUpiQrFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !hostelProfile?.id || isUploadingUpiQr) return;
    if (!['image/png', 'image/jpeg'].includes(file.type)) {
      toast.error('Choose a PNG or JPG image.');
      return;
    }
    if (!file.size || file.size > 3 * 1024 * 1024) {
      toast.error('QR image must be 3 MB or smaller.');
      return;
    }
    setIsUploadingUpiQr(true);
    try {
      const uploaded = await uploadHostelUpiQr(hostelProfile.id, file);
      await updateHostelProfile({ ...hostelProfile, upiQrImagePath: uploaded.path });
      toast.success('UPI QR image uploaded.');
    } catch (error) {
      console.error('UPI QR upload failed:', error);
      toast.error(error instanceof Error ? error.message : 'Could not upload UPI QR image.');
    } finally {
      setIsUploadingUpiQr(false);
    }
  };

  const handleRemoveUpiQr = async () => {
    if (!hostelProfile?.id || isUploadingUpiQr || !hostelProfile.upiQrImagePath) return;
    setIsUploadingUpiQr(true);
    try {
      await deleteHostelUpiQr(hostelProfile.id);
      await updateHostelProfile({ ...hostelProfile, upiQrImagePath: null, upiQrEnabled: false });
      setUpiQrEnabled(false);
      toast.success('UPI QR image removed.');
    } catch (error) {
      console.error('UPI QR removal failed:', error);
      toast.error(error instanceof Error ? error.message : 'Could not remove UPI QR image.');
    } finally {
      setIsUploadingUpiQr(false);
    }
  };

  const handleVerifyCurrentPassword = async (e?: React.MouseEvent) => {
    e?.preventDefault();
    if (!currentPassword) {
      toast.error('Please enter your current password');
      return;
    }
    setIsVerifyingPassword(true);
    try {
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError || !user?.email) throw new Error('Could not get user email');
      const { error: signInError } = await supabase.auth.signInWithPassword({ email: user.email, password: currentPassword });
      if (signInError) throw new Error('Current password is incorrect');
      setIsCurrentPasswordVerified(true);
      toast.success('Password verified');
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || 'Failed to verify password');
    } finally {
      setIsVerifyingPassword(false);
    }
  };

  const handlePasswordChange = async () => {
    if (!isCurrentPasswordVerified) {
      toast.error('Please verify current password first');
      return;
    }
    if (!newPassword || !confirmPassword) return;
    if (newPassword !== confirmPassword) {
      toast.error('Passwords do not match');
      return;
    }
    if (newPassword.length < 6) {
      toast.error('Password must be at least 6 characters');
      return;
    }
    setIsChangingPassword(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      toast.success('Password updated successfully');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setIsCurrentPasswordVerified(false);
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || 'Failed to update password');
    } finally {
      setIsChangingPassword(false);
    }
  };

  const escapeCsvValue = (value: unknown) => {
    if (value === null || value === undefined) return '';
    let text = String(value);
    if (/^[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };

  const downloadCsv = async (filename: string, headers: string[], rows: unknown[][]) => {
    const csv = [
      headers.map(escapeCsvValue).join(','),
      ...rows.map(row => row.map(escapeCsvValue).join(',')),
    ].join('\r\n');
    const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' });
    await downloadFile(blob, filename);
  };

  const handleExport = async (type: string) => {
    try {
      const dateStamp = new Intl.DateTimeFormat('en-CA', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());

      if (type === 'Residents CSV') {
        const rows = [
          ...residents.map(resident => {
            const { roomName, bedName } = getNamesFromIds(floors, resident.roomId, resident.bedId);
            const floorName = floors.find(floor => floor.rooms.some(room => room.id === resident.roomId))?.name || '';
            return {
              name: resident.name,
              phone: resident.phone,
              floor: floorName,
              room: roomName,
              bed: bedName,
              joinDate: resident.joinDate,
              status: resident.status || 'active',
              paymentStatus: resident.paymentStatus,
              dueAmount: resident.dueAmount || 0,
              emergencyPhone: resident.emergencyPhone,
              aadhar: resident.aadhar,
              monthlyRent: resident.monthlyRent,
              state: resident.state,
              country: resident.country,
              areaAndCity: resident.areaAndCity,
            };
          }),
          ...pastResidents.map(resident => {
            const { roomName, bedName } = getNamesFromIds(floors, resident.roomId, resident.bedId);
            const floorName = floors.find(floor => floor.rooms.some(room => room.id === resident.roomId))?.name || '';
            return {
              name: resident.name,
              phone: resident.phone,
              floor: floorName,
              room: roomName,
              bed: bedName,
              joinDate: resident.joinDate,
              status: 'left',
              paymentStatus: '',
              dueAmount: '',
              emergencyPhone: resident.emergencyPhone,
              aadhar: resident.aadhar,
              monthlyRent: '',
              state: resident.state,
              country: resident.country,
              areaAndCity: resident.areaAndCity,
              vacateDate: resident.vacateDate,
              vacateReason: resident.reason,
            };
          }),
        ];

        await downloadCsv(
          `residents-${dateStamp}.csv`,
          ['Name', 'Phone', 'Floor', 'Room', 'Bed', 'Join Date', 'Status', 'Payment Status', 'Due Amount', 'Emergency Phone', 'Aadhar', 'Monthly Rent', 'State', 'Country', 'Vacate Date', 'Vacate Reason'],
          rows.map(row => [
            row.name, row.phone, row.floor, row.room, row.bed, row.joinDate, row.status,
            row.paymentStatus, row.dueAmount, row.emergencyPhone, row.aadhar, row.monthlyRent,
            row.state, row.country, 'vacateDate' in row ? row.vacateDate : '',
            'vacateReason' in row ? row.vacateReason : '',
          ]),
        );
      } else if (type === 'Payments CSV') {
        const paymentRows: unknown[][] = [];

        [...residents, ...pastResidents].forEach(resident => {
          const { roomName, bedName } = getNamesFromIds(floors, resident.roomId, resident.bedId);
          (resident.paymentHistory || []).forEach(payment => {
            paymentRows.push([
              resident.name,
              resident.phone,
              roomName,
              bedName,
              payment.date,
              payment.amount,
              payment.status,
              payment.method || '',
              payment.title || 'Rent Payment',
              resident.id,
            ]);
          });

          if (resident.securityDeposit && resident.isDepositPaid) {
            paymentRows.push([
              resident.name,
              resident.phone,
              roomName,
              bedName,
              resident.depositPaidDate || resident.joinDate,
              resident.securityDeposit,
              'paid',
              '',
              'Security Deposit',
              resident.id,
            ]);
          }
        });

        paymentRows.sort((a, b) => String(b[4]).localeCompare(String(a[4])));
        await downloadCsv(
          `payments-${dateStamp}.csv`,
          ['Resident Name', 'Phone', 'Room', 'Bed', 'Payment Date', 'Amount', 'Status', 'Method', 'Title', 'Resident ID'],
          paymentRows,
        );
      } else if (type === 'Join requests') {
        await downloadCsv(
          `join-requests-${dateStamp}.csv`,
          ['Name', 'Phone', 'Occupation', 'Preferred Room', 'Preferred Sharing', 'Emergency Contact', 'Aadhar', 'State', 'Country', 'Request Date', 'Status', 'Stay Duration (Days)', 'Additional Question'],
          joinRequests.map(request => [
            request.name,
            request.phone,
            request.occupation,
            request.preferredRoom,
            request.preferredSharing,
            request.emergencyContact,
            request.aadharNumber,
            request.state,
            request.country,
            request.requestDate,
            request.status,
            request.stayDuration,
            request.additionalQuestion,
          ]),
        );
      }

      toast.success(`${type} ready to save`);
    } catch (error) {
      console.error(`Failed to export ${type}:`, error);
      toast.error(`Failed to download ${type}`);
    }
  };

  const confirmLogout = async () => {
    try {
      await logoutCurrentSession();
      setShowLogoutModal(false);
      toast.success('Logged out.');
      navigate(ROUTES.login.path, { replace: true });
    } catch (error) {
      console.error('Could not clear the local authentication session:', error);
      toast.error('Could not clear this device’s authentication session. Please try again.');
    }
  };

  const inputPhone = (value: string | undefined) => (value || '').replace(/\D/g, '').slice(-10);

  // Edit Template Modal
  const handleCloseEditTemplate = () => {
    setReminderTemplate(templateBeforeEdit);
    setIsEditingTemplate(false);
  };

  const handleOpenEditTemplate = () => {
    setTemplateBeforeEdit(reminderTemplate);
    setIsEditingTemplate(true);
  };

  const renderEditTemplateModal = () => {
    if (!isEditingTemplate) return null;
    return (
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 backdrop-blur-sm sm:items-center sm:p-4"
        onClick={handleCloseEditTemplate}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 16 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 16 }}
          className="flex max-h-[100dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:max-h-[calc(100dvh-2rem)] sm:rounded-3xl"
          onClick={e => e.stopPropagation()}
        >
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-100 p-4 sm:p-6">
            <div>
              <h3 className="text-xl font-extrabold text-slate-900">Edit Reminder Template</h3>
              <p className="mt-1 text-sm text-slate-500">Customize the WhatsApp message sent for rent reminders.</p>
            </div>
            <button
              onClick={handleCloseEditTemplate}
              className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
            >
              <X size={20} />
            </button>
          </div>
          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain p-4 sm:p-6">
            <div>
              <label className="block text-xs font-extrabold uppercase tracking-[0.08em] text-slate-500 mb-3">Available Placeholders</label>
              <p className="text-sm text-slate-600">Drag or click placeholder badges to place them in your message.</p>
            </div>
            <Field label="Template message" hint="Tap a placeholder to insert it, or drag it into the message">
              <TemplateEditor value={reminderTemplate} onChange={setReminderTemplate} />
            </Field>
            <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-4">
              <p className="text-sm font-bold text-slate-900">Fixed signature (added automatically)</p>
              <p className="mt-1 text-sm text-slate-600 font-mono">{getReminderSignature(hostelProfile?.reminderTemplate)}</p>
            </div>
          </div>
          <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-slate-100 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:flex-row sm:justify-end sm:gap-3 sm:p-6">
            <button onClick={handleCloseEditTemplate} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-extrabold text-slate-700 hover:bg-slate-50 sm:w-auto">Cancel</button>
            <button onClick={() => void handleSaveReminderSettings()} disabled={isSaving || !hasReminderTemplateChanges} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#155dfc] px-5 py-3 text-sm font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"><Save size={16} /> {isSaving ? 'Saving…' : 'Save template'}</button>
          </div>
        </motion.div>
      </motion.div>
    );
  };

  const renderContent = () => {
    if (activeTab === 'notifications') return <NativePushSettings />;
    if (activeTab === 'hostel') {
      return (
        <motion.section key="hostel" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-[0_20px_60px_-32px_rgba(15,23,42,0.28)]">
          <SectionHeader icon={Building2} eyebrow="Workspace identity" title="Hostel profile" description="Keep the details your residents see accurate and up to date." />
          <form onSubmit={handleSaveHostelDetails} onChange={(event) => setIsHostelDetailsDirty(hasHostelDetailsChanges(event.currentTarget))} className="space-y-7 p-5 sm:p-7">
            <div className="grid gap-5 md:grid-cols-2">
              <Field label="Hostel name" hint="Locked">
                <div className="relative">
                  <Building2 size={17} className="absolute left-4 top-3.5 text-slate-400" />
                  <input
                    value={hostelProfile?.hostelName || 'My Hostel'}
                    disabled
                    readOnly
                    className={cn(fieldClassName, 'pl-11 pr-10 cursor-not-allowed bg-slate-100 text-slate-500 border-slate-200 select-none')}
                  />
                  <Lock size={15} className="absolute right-4 top-3.5 text-slate-400" />
                </div>
              </Field>
              <Field label="Owner name" hint="Locked">
                <div className="relative">
                  <User size={17} className="absolute left-4 top-3.5 text-slate-400" />
                  <input
                    value={hostelProfile?.ownerName || 'Hostel Owner'}
                    disabled
                    readOnly
                    className={cn(fieldClassName, 'pl-11 pr-10 cursor-not-allowed bg-slate-100 text-slate-500 border-slate-200 select-none')}
                  />
                  <Lock size={15} className="absolute right-4 top-3.5 text-slate-400" />
                </div>
              </Field>
              <Field label="Mobile number" hint="10 digits">
                <div className="flex"><span className="inline-flex items-center rounded-l-xl border border-r-0 border-slate-200 bg-slate-100 px-4 text-sm font-bold text-slate-500">+91</span><input name="phone" type="tel" defaultValue={inputPhone(hostelProfile?.phone)} inputMode="numeric" pattern="\d{10}" minLength={10} maxLength={10} onInput={(e) => { e.currentTarget.value = e.currentTarget.value.replace(/\D/g, '').slice(0, 10); }} className={cn(fieldClassName, 'rounded-l-none')} /></div>
              </Field>
              <Field label="Email address" hint="Locked">
                <div className="relative">
                  <Mail size={17} className="absolute left-4 top-3.5 text-slate-400" />
                  <input
                    type="email"
                    value={hostelProfile?.email || session?.user?.email || ''}
                    disabled
                    readOnly
                    className={cn(fieldClassName, 'pl-11 pr-10 cursor-not-allowed bg-slate-100 text-slate-500 border-slate-200 select-none')}
                  />
                  <Lock size={15} className="absolute right-4 top-3.5 text-slate-400" />
                </div>
              </Field>
              <Field label="City"><input name="city" defaultValue={hostelProfile?.city || ''} className={fieldClassName} /></Field>
              <Field label="State"><input name="state" defaultValue={hostelProfile?.state || ''} className={fieldClassName} /></Field>
              <Field label="Country"><select name="country" defaultValue={hostelProfile?.country || 'India'} className={cn(fieldClassName, 'appearance-none')}><option value="India">India</option></select></Field>
              <Field label="PIN code"><input name="pincode" defaultValue={hostelProfile?.pincode || ''} className={fieldClassName} /></Field>
            </div>
            <div className="flex flex-col justify-between gap-4 border-t border-slate-100 pt-5 sm:flex-row sm:items-center">
              <button type="submit" disabled={isSaving || !isHostelDetailsDirty} className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#155dfc] px-5 py-3 text-sm font-extrabold text-white shadow-lg shadow-[#155dfc]/20 transition hover:bg-[#104bc9] disabled:cursor-not-allowed disabled:opacity-50"><Save size={16} /> Save changes</button>
            </div>
          </form>
          <div className="border-t border-slate-100">
            <div className="flex flex-col gap-3 px-5 pt-6 sm:flex-row sm:items-start sm:justify-between sm:px-7">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">Accommodation Terms &amp; Policies</h3>
                <p className="mt-1 text-sm leading-6 text-slate-500">Add policies to show in this hostel’s joining form.</p>
              </div>
              {savedJoinPolicyForm.length > 0 && (
                <span className="inline-flex w-fit shrink-0 items-center rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[11px] font-extrabold uppercase tracking-[0.08em] text-slate-500">
                  {savedJoinPolicyForm.length} {savedJoinPolicyForm.length === 1 ? 'policy' : 'policies'} saved
                </span>
              )}
            </div>
            {isPolicyEditing ? (
              <form onSubmit={(event) => void handleSaveJoinPolicies(event)} className="space-y-5 p-5 pt-4 sm:p-7 sm:pt-5">
                <div className="space-y-3">
                  {joinPolicyForm.map((policy, index) => (
                    <div key={index} className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 shadow-[0_14px_34px_-34px_rgba(15,23,42,0.6)]">
                      <div className="mb-3 flex items-center justify-between gap-3">
                        <span className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.08em] text-slate-500">
                          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-white text-[11px] font-black text-[#155dfc] tabular-nums ring-1 ring-inset ring-slate-200">{String(index + 1).padStart(2, '0')}</span>
                          Policy {index + 1}
                        </span>
                        <button type="button" onClick={() => setJoinPolicyForm(current => current.filter((_, itemIndex) => itemIndex !== index))} aria-label={`Remove policy ${index + 1}`} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-bold text-rose-600 transition hover:bg-rose-50"><Trash2 size={14} /> Remove</button>
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <Field label="Policy title"><input maxLength={100} value={policy.title} onChange={event => setJoinPolicyForm(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, title: event.target.value } : item))} className={fieldClassName} placeholder="e.g. Visitor hours" /></Field>
                        <Field label="Description"><textarea maxLength={1000} rows={3} value={policy.description} onChange={event => setJoinPolicyForm(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, description: event.target.value } : item))} className={fieldClassName} placeholder="Describe this hostel policy" /></Field>
                      </div>
                    </div>
                  ))}
                  {joinPolicyForm.length === 0 && (
                    <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/60 px-5 py-6 text-center">
                      <p className="text-sm font-bold text-slate-700">No policies added yet</p>
                      <p className="mt-1 text-sm text-slate-500">Add at least one policy to show terms in the joining form.</p>
                    </div>
                  )}
                  <button type="button" onClick={() => setJoinPolicyForm(current => [...current, { title: '', description: '' }])} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-50"><Plus size={15} />Add policy</button>
                </div>
                <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-end">
                  <button type="button" onClick={handleCancelJoinPolicyEdit} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-extrabold text-slate-700 transition hover:bg-slate-50"><X size={16} /> Cancel</button>
                  <button type="submit" disabled={isSaving || !hasJoinPolicyChanges} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#155dfc] px-5 py-3 text-sm font-extrabold text-white shadow-lg shadow-[#155dfc]/20 transition hover:bg-[#104bc9] disabled:cursor-not-allowed disabled:opacity-50"><Save size={16} />{isSaving ? 'Saving…' : 'Save terms & policies'}</button>
                </div>
              </form>
            ) : savedJoinPolicyForm.length > 0 ? (
              <div className="p-5 pt-4 sm:p-7 sm:pt-5">
                <ul className="space-y-3">
                  {savedJoinPolicyForm.map((policy, index) => (
                    <li key={`${policy.title}-${index}`} className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white py-4 pl-5 pr-4 shadow-[0_18px_40px_-36px_rgba(15,23,42,0.65)] transition hover:border-slate-300 hover:shadow-[0_22px_46px_-34px_rgba(15,23,42,0.5)] sm:py-5 sm:pl-6 sm:pr-5">
                      <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-[#155dfc] to-indigo-400" />
                      <div className="flex items-start gap-3 sm:gap-4">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#155dfc]/10 text-[11px] font-black tabular-nums text-[#155dfc]">{String(index + 1).padStart(2, '0')}</span>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-extrabold text-slate-900 sm:text-[15px]">{policy.title}</p>
                          <p className="mt-1.5 whitespace-pre-line text-sm leading-6 text-slate-500">{policy.description}</p>
                        </div>
                        <button type="button" onClick={() => setIsPolicyEditing(true)} aria-label={`Edit ${policy.title || `policy ${index + 1}`}`} className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-bold text-slate-700 transition hover:border-[#155dfc]/40 hover:bg-[#155dfc]/5 hover:text-[#155dfc] sm:px-3"><Edit size={14} /><span className="hidden sm:inline">Edit</span></button>
                      </div>
                    </li>
                  ))}
                </ul>
                <div className="mt-4 flex justify-end">
                  <button type="button" onClick={() => { setJoinPolicyForm(current => [...current, { title: '', description: '' }]); setIsPolicyEditing(true); }} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-50"><Plus size={15} />Add policy</button>
                </div>
              </div>
            ) : (
              <div className="p-5 pt-4 sm:p-7 sm:pt-5">
                <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/60 px-5 py-8 text-center">
                  <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-white text-[#155dfc] ring-1 ring-inset ring-slate-200"><ShieldCheck size={20} strokeWidth={2.2} /></div>
                  <p className="mt-3 text-sm font-extrabold text-slate-800">No terms or policies saved yet</p>
                  <p className="mx-auto mt-1 max-w-sm text-sm leading-6 text-slate-500">Policies you add here appear in the joining form so residents know the house rules before they move in.</p>
                  <button type="button" onClick={() => { setJoinPolicyForm([{ title: '', description: '' }]); setIsPolicyEditing(true); }} className="mt-4 inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#155dfc] px-4 py-2 text-sm font-extrabold text-white shadow-lg shadow-[#155dfc]/20 transition hover:bg-[#104bc9]"><Plus size={15} /> Add your first policy</button>
                </div>
              </div>
            )}
          </div>
        </motion.section>
      );
    }

    if (activeTab === 'layout') {
      return (
        <motion.section key="layout" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-[0_20px_60px_-32px_rgba(15,23,42,0.28)]">
          <SectionHeader icon={LayoutGrid} eyebrow="Property structure" title="Rooms & residents" description="Set up rooms, then add residents to vacant beds in bulk." />
          <div className="space-y-7 p-5 sm:p-7">
            <div className="grid gap-4 sm:grid-cols-3">
              {[
                { label: 'Floors', value: numFloors, icon: Layers, tile: 'bg-[#155dfc]/10 text-[#155dfc] ring-[#155dfc]/15', bar: 'bg-[#155dfc]' },
                { label: 'Rooms', value: numRooms, icon: DoorOpen, tile: 'bg-violet-50 text-violet-600 ring-violet-100', bar: 'bg-violet-500' },
                { label: 'Beds', value: numBeds, icon: BedDouble, tile: 'bg-cyan-50 text-cyan-600 ring-cyan-100', bar: 'bg-cyan-500' },
              ].map(({ label, value, icon: Icon, tile, bar }) => (
                <div key={label} className="group relative overflow-hidden rounded-2xl border border-slate-200/80 bg-white px-5 py-4 shadow-[0_12px_32px_-26px_rgba(15,23,42,0.5)] transition hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-[0_20px_44px_-28px_rgba(15,23,42,0.45)]">
                  <span aria-hidden="true" className={cn('absolute inset-x-0 top-0 h-1', bar)} />
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3.5">
                      <div className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ring-1 ring-inset', tile)}>
                        <Icon size={20} strokeWidth={2.2} />
                      </div>
                      <p className="text-[32px] font-black leading-none tracking-tight text-slate-900 tabular-nums">{value}</p>
                    </div>
                    <span className="shrink-0 text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-400">{label}</span>
                  </div>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between gap-3 border border-slate-200 rounded-2xl p-4 bg-slate-50/60">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-600"><LayoutGrid size={18} /></div>
                <div><p className="text-sm font-extrabold text-slate-800">Show bed layout</p><p className="text-xs text-slate-500">Display the visual layout on your dashboard</p></div>
              </div>
              <button type="button" aria-label="Toggle bed layout" onClick={() => setShowBedLayout(!showBedLayout)} className={cn('relative ml-2 h-6 w-11 rounded-full transition-colors', showBedLayout ? 'bg-[#155dfc]' : 'bg-slate-300')}><span className={cn('absolute top-1 h-4 w-4 rounded-full bg-white shadow-sm transition-transform', showBedLayout ? 'left-6' : 'left-1')} /></button>
            </div>
            <div ref={propertyLayoutRef} className={cn('border-t border-slate-100 pt-5', useLayoutFullscreenFallback && 'fixed inset-0 z-[100] overflow-y-auto bg-white p-4 sm:p-6', isLayoutFullscreen && 'overflow-y-auto bg-white p-4 sm:p-6')}>
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div role="tablist" aria-label="Property layout" className="flex w-full gap-1 rounded-xl bg-slate-100 p-1 sm:w-fit">
                <button type="button" role="tab" aria-selected={propertyLayoutTab === 'rooms'} onClick={() => setPropertyLayoutTab('rooms')} className={cn('inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-extrabold transition sm:flex-none', propertyLayoutTab === 'rooms' ? 'bg-white text-[#155dfc] shadow-sm' : 'text-slate-500 hover:text-slate-800')}><LayoutGrid size={16} /> Rooms</button>
                <button type="button" role="tab" aria-selected={propertyLayoutTab === 'residents'} onClick={() => setPropertyLayoutTab('residents')} className={cn('inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-extrabold transition sm:flex-none', propertyLayoutTab === 'residents' ? 'bg-white text-[#155dfc] shadow-sm' : 'text-slate-500 hover:text-slate-800')}><Users size={16} /> Residents</button>
              </div>
              <button type="button" onClick={() => void togglePropertyLayoutFullscreen()} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50">{isLayoutFullscreen || useLayoutFullscreenFallback ? <Minimize2 size={16} /> : <Maximize2 size={16} />}{isLayoutFullscreen || useLayoutFullscreenFallback ? 'Exit full screen' : 'Full screen'}</button>
              </div>
              {propertyLayoutTab === 'rooms' ? <div className="space-y-5">
              <div><h3 className="text-base font-extrabold text-slate-900">Room list</h3><p className="mt-1 text-sm text-slate-500">Open a floor to edit its rooms. Save changes once per floor.</p></div>
              {floors.map(floor => (
                <section key={floor.id} className="overflow-hidden rounded-2xl border border-slate-200">
                  <button type="button" aria-expanded={expandedFloorId === floor.id} onClick={() => setExpandedFloorId(current => current === floor.id ? null : floor.id)} className="flex min-h-12 w-full items-center justify-between gap-3 bg-slate-50 px-4 py-3 text-left transition-colors hover:bg-slate-100">
                    <span className="flex min-w-0 items-center gap-2.5 text-sm font-extrabold text-slate-700">
                      <ChevronRight size={16} className={cn('shrink-0 text-slate-400 transition-transform', expandedFloorId === floor.id && 'rotate-90')} />
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#155dfc]/10 text-[#155dfc]"><Layers size={15} strokeWidth={2.2} /></span>
                      <span className="truncate">{floor.name}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-1 text-[11px] font-bold text-slate-600 ring-1 ring-inset ring-slate-200"><DoorOpen size={12} /> {floor.rooms.length} rooms</span>
                      <span className="hidden items-center gap-1 rounded-full bg-white px-2 py-1 text-[11px] font-bold text-slate-600 ring-1 ring-inset ring-slate-200 sm:inline-flex"><BedDouble size={12} /> {floor.rooms.reduce((total, room) => total + room.beds.length, 0)} beds</span>
                    </span>
                  </button>
                  {expandedFloorId === floor.id && <div className="divide-y divide-slate-100">
                    {floor.rooms.map(room => {
                      const edit = roomEdits[room.id] || { number: room.number, sharing: room.beds.length };
                      const occupied = room.beds.filter(bed => bed.status !== 'vacant').length;
                      const availableTypes = [...configuredSharingTypes, ...Object.keys(sharingRentMap).map(Number)];
                      const sharingTypes = [...new Set([...(availableTypes.length ? availableTypes : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), room.beds.length])]
                        .filter(value => value > 0 && value >= occupied)
                        .sort((a, b) => a - b);
                      const isDeleted = deletedRoomIds.has(room.id);
                      return <div key={room.id} className={cn('grid grid-cols-[minmax(0,1fr)_minmax(110px,0.6fr)_auto] items-center gap-2 px-3 py-2 sm:grid-cols-[minmax(0,1fr)_minmax(130px,0.55fr)_auto] sm:px-4', isDeleted && 'bg-rose-50/70')}>
                        <label className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-2"><span className="text-xs font-bold text-slate-500">Room name</span><input disabled={isDeleted || savingFloorId === floor.id} aria-label={`${room.number} room name`} value={edit.number} onChange={event => setRoomEdits(current => ({ ...current, [room.id]: { ...edit, number: event.target.value } }))} className="min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm font-semibold text-slate-800 outline-none focus:border-[#155dfc] disabled:opacity-50" /></label>
                        <label className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-2"><span className="text-xs font-bold text-slate-500">Sharing</span><select disabled={isDeleted || savingFloorId === floor.id} aria-label={`${room.number} sharing type`} value={edit.sharing > 0 ? edit.sharing : ''} onChange={event => setRoomEdits(current => ({ ...current, [room.id]: { ...edit, sharing: Number(event.target.value) } }))} className="min-w-0 rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm font-semibold text-slate-800 outline-none focus:border-[#155dfc] disabled:opacity-50"><option value="" disabled>Select</option>{sharingTypes.map(value => <option key={value} value={value}>{value}</option>)}</select></label>
                        <button type="button" disabled={savingFloorId === floor.id} aria-label={isDeleted ? `Restore room ${room.number}` : `Delete room ${room.number}`} onClick={() => setDeletedRoomIds(current => { const next = new Set(current); isDeleted ? next.delete(room.id) : next.add(room.id); return next; })} className={cn('inline-flex h-10 w-10 items-center justify-center rounded-lg border transition-colors disabled:opacity-50', isDeleted ? 'border-emerald-200 bg-white text-emerald-700 hover:bg-emerald-50' : 'border-rose-200 bg-white text-rose-600 hover:bg-rose-50')}>{isDeleted ? <Check size={16} /> : <Trash2 size={16} />}</button>
                      </div>;
                    })}
                    {(newRoomDrafts[floor.id] || []).map(room => {
                      const availableTypes = [...new Set([...configuredSharingTypes, ...Object.keys(sharingRentMap).map(Number)])].filter(value => value > 0).sort((a, b) => a - b);
                      const sharingTypes = availableTypes.length ? availableTypes : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
                      return <div key={room.id} className="grid grid-cols-[minmax(0,1fr)_minmax(110px,0.6fr)_auto] items-center gap-2 bg-blue-50/50 px-3 py-2 sm:grid-cols-[minmax(0,1fr)_minmax(130px,0.55fr)_auto] sm:px-4">
                        <label className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-2"><span className="text-xs font-bold text-blue-700">New room</span><input aria-label="New room name" value={room.number} onChange={event => setNewRoomDrafts(current => ({ ...current, [floor.id]: (current[floor.id] || []).map(item => item.id === room.id ? { ...item, number: event.target.value } : item) }))} className="min-w-0 rounded-lg border border-blue-200 bg-white px-2.5 py-2 text-sm font-semibold text-slate-800 outline-none focus:border-[#155dfc]" placeholder="Room name" /></label>
                        <label className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-2"><span className="text-xs font-bold text-slate-500">Sharing</span><select aria-label="New room sharing type" value={room.sharing || ''} onChange={event => setNewRoomDrafts(current => ({ ...current, [floor.id]: (current[floor.id] || []).map(item => item.id === room.id ? { ...item, sharing: Number(event.target.value) } : item) }))} className="min-w-0 rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm font-semibold text-slate-800 outline-none focus:border-[#155dfc]"><option value="" disabled>Select</option>{sharingTypes.map(value => <option key={value} value={value}>{value} Sharing</option>)}</select></label>
                        <button type="button" aria-label="Remove new room" onClick={() => setNewRoomDrafts(current => ({ ...current, [floor.id]: (current[floor.id] || []).filter(item => item.id !== room.id) }))} className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50"><X size={16} /></button>
                      </div>;
                    })}
                    {floor.rooms.length === 0 && !(newRoomDrafts[floor.id]?.length) && <p className="p-4 text-sm text-slate-500">No rooms on this floor yet.</p>}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 p-3">
                      <button type="button" disabled={savingFloorId === floor.id} onClick={() => addRoomDraft(floor.id)} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"><Plus size={15} />Add room</button>
                      <button type="button" disabled={savingFloorId === floor.id} onClick={() => void saveFloorEdits(floor.id)} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#155dfc] px-4 py-2 text-sm font-extrabold text-white hover:bg-[#104bc9] disabled:cursor-not-allowed disabled:opacity-50"><Save size={15} />{savingFloorId === floor.id ? 'Saving…' : 'Save floor changes'}</button>
                    </div>
                  </div>}
                </section>
              ))}
              </div> : <PropertyResidentsList />}
            </div>
            <div className="flex flex-col gap-3 border-t border-slate-100 pt-6 sm:flex-row"><button onClick={() => navigate(ROUTES.rooms.path)} className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#155dfc] px-5 py-3 text-sm font-extrabold text-white hover:bg-[#104bc9]">Manage rooms & beds <ChevronRight size={16} /></button></div>
          </div>
        </motion.section>
      );
    }

    if (activeTab === 'reminders') {
      return (
        <motion.section key="reminders" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-[0_20px_60px_-32px_rgba(15,23,42,0.28)]">
          <SectionHeader icon={Bell} eyebrow="Payment workflow" title="Payment reminders" description="Set a consistent tone for rent reminders sent from Hostelrr." />
          <div className="space-y-7 p-5 sm:p-7">
            {hostelProfile?.rent_cycle_type === 'monthly_fixed' && (
              <div className="max-w-sm"><Field label="Monthly rent due date"><select defaultValue="5" className={cn(fieldClassName, 'appearance-none')}>{Array.from({ length: 31 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}</select></Field></div>
            )}
            <Field label="WhatsApp rent reminder">
              <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                <div className="flex-1 min-w-0">
                  <TemplateEditor value={reminderTemplate} onChange={setReminderTemplate} disabled />
                  <span className="mt-2 inline-flex items-center gap-2 rounded-lg bg-slate-100 px-3 py-2 text-xs font-bold text-slate-600"><Lock size={13} /> {getReminderSignature(hostelProfile?.reminderTemplate)} <span className="font-medium text-slate-400">(fixed by Hostelrr)</span></span>
                </div>
                <button
                  type="button"
                  onClick={handleOpenEditTemplate}
                  className="inline-flex min-h-11 w-full shrink-0 items-center justify-center gap-2 self-start rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm transition-colors hover:border-slate-300 hover:bg-slate-50 sm:w-auto"
                >
                  <Edit size={15} /> Edit
                </button>
              </div>
            </Field>
            <div role="tablist" aria-label="Reminder UPI options" className="flex w-full gap-1 rounded-xl bg-slate-100 p-1 sm:w-fit">
              <button type="button" role="tab" aria-selected={reminderTab === 'upi-links'} onClick={() => { setReminderTab('upi-links'); setIsQrMenuOpen(false); }} className={cn('inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-extrabold transition sm:flex-none', reminderTab === 'upi-links' ? 'bg-white text-[#155dfc] shadow-sm' : 'text-slate-500 hover:text-slate-800')}><Link2 size={16} /> UPI Links</button>
              <button type="button" role="tab" aria-selected={reminderTab === 'qr'} onClick={() => { setReminderTab('qr'); setIsQrMenuOpen(false); }} className={cn('inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-extrabold transition sm:flex-none', reminderTab === 'qr' ? 'bg-white text-[#155dfc] shadow-sm' : 'text-slate-500 hover:text-slate-800')}><QrCode size={16} /> QR Code</button>
            </div>
            {reminderTab === 'upi-links' ? (
            <div className="space-y-5 rounded-2xl border border-slate-200 p-4 sm:p-5">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-extrabold text-slate-800">UPI Payment Links</p>
                  <p className="mt-1 text-xs leading-5 text-slate-500">Use your saved UPI IDs to add one payment option to rent reminders. Payments still require your usual verification.</p>
                </div>
                <button type="button" role="switch" aria-checked={upiPaymentLinksEnabled} aria-label="Enable UPI Payment Links" onClick={() => setUpiPaymentLinksEnabled(value => !value)} className={cn('relative h-6 w-11 shrink-0 rounded-full transition-colors', upiPaymentLinksEnabled ? 'bg-[#155dfc]' : 'bg-slate-300')}><span className={cn('absolute top-1 h-4 w-4 rounded-full bg-white shadow-sm transition-transform', upiPaymentLinksEnabled ? 'left-6' : 'left-1')} /></button>
              </div>
              {upiPaymentLinksEnabled && <div className="space-y-3 border-t border-slate-100 pt-4">
                <p className="text-xs leading-5 text-slate-500">Only the primary account appears in each reminder, to avoid multiple links requesting the same balance. Other saved IDs remain available when you change the primary account.</p>
                {upiAccounts.map((account, index) => {
                  const isUpiIdVisible = visibleUpiIds[index] === true;
                  return (
                    <div key={index} className="grid gap-3 rounded-xl bg-slate-50 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
                      <Field label="UPI ID">
                        <div className="relative">
                          <input type={isUpiIdVisible ? 'text' : 'password'} value={account.upiId} onChange={event => setUpiAccounts(current => current.map((item, i) => i === index ? { ...item, upiId: event.target.value } : item))} placeholder="owner@okaxis" className={cn(fieldClassName, 'pr-12')} autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} />
                          <button type="button" onClick={() => toggleUpiIdVisibility(index)} aria-label={isUpiIdVisible ? `Hide UPI ID ${index + 1}` : `Show UPI ID ${index + 1}`} aria-pressed={isUpiIdVisible} title={isUpiIdVisible ? 'Hide UPI ID' : 'Show UPI ID'} className="absolute right-1.5 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-200/70 hover:text-slate-600">{isUpiIdVisible ? <EyeOff size={16} /> : <Eye size={16} />}</button>
                        </div>
                      </Field>
                      <Field label="Display name" hint="Optional"><input value={account.displayName} onChange={event => setUpiAccounts(current => current.map((item, i) => i === index ? { ...item, displayName: event.target.value } : item))} placeholder="Google Pay" className={fieldClassName} /></Field>
                      <div className="flex gap-2 sm:pb-1">
                        <button type="button" onClick={() => setUpiAccounts(current => current.map((item, i) => ({ ...item, isPrimary: i === index })))} aria-pressed={account.isPrimary} className={cn('min-h-11 rounded-xl px-3 text-xs font-bold', account.isPrimary ? 'bg-blue-100 text-blue-700' : 'border border-slate-200 bg-white text-slate-600')}>{account.isPrimary ? 'Primary' : 'Set primary'}</button>
                        <button type="button" aria-label="Delete UPI ID" onClick={() => removeUpiAccount(index)} className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-200 bg-white px-3 text-slate-500 hover:text-red-600"><Trash2 size={15} /></button>
                      </div>
                    </div>
                  );
                })}
                <button type="button" onClick={addUpiAccount} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm font-bold text-slate-700"><Plus size={15} /> Add UPI ID</button>
              </div>}
            </div>
            ) : (
            <div className="space-y-5 rounded-2xl border border-slate-200 p-4 sm:p-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="flex items-center gap-2 text-sm font-extrabold text-slate-800"><QrCode size={17} /> UPI QR Code</p>
                  <p className="mt-1 text-xs leading-5 text-slate-500">Let residents pay hostel rent by scanning your UPI QR code.</p>
                </div>
                <button type="button" role="switch" aria-checked={upiQrEnabled} aria-label="Include QR code in WhatsApp reminders" disabled={!hostelProfile?.upiQrImagePath} onClick={() => setUpiQrEnabled(value => !value)} className={cn('relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40', upiQrEnabled ? 'bg-[#155dfc]' : 'bg-slate-300')}><span className={cn('absolute top-1 h-4 w-4 rounded-full bg-white shadow-sm transition-transform', upiQrEnabled ? 'left-6' : 'left-1')} /></button>
              </div>
              {hostelProfile?.upiQrImagePath ? (
                <div className="flex flex-col gap-4 rounded-xl bg-slate-50 p-4 sm:flex-row sm:items-center">
                  <img src={getUpiQrPublicUrl(hostelProfile.upiQrImagePath)} alt="Hostel UPI QR code" className="h-44 w-44 rounded-xl border border-slate-200 bg-white object-contain p-2" />
                  <div ref={qrMenuRef} className="relative">
                    <button type="button" aria-haspopup="menu" aria-expanded={isQrMenuOpen} onClick={() => setIsQrMenuOpen(open => !open)} disabled={isUploadingUpiQr} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#155dfc] px-4 py-2 text-sm font-bold text-white disabled:opacity-50"><Settings2 size={15} /> Manage <ChevronDown size={15} className={cn('transition-transform', isQrMenuOpen && 'rotate-180')} /></button>
                    {isQrMenuOpen && (
                      <div role="menu" aria-label="Manage UPI QR" className="absolute left-0 top-full z-20 mt-2 w-48 overflow-hidden rounded-xl border border-slate-200 bg-white p-1 shadow-lg sm:left-auto sm:right-0">
                        <button type="button" role="menuitem" disabled={isUploadingUpiQr} onClick={() => { setIsQrMenuOpen(false); upiQrInputRef.current?.click(); }} className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"><Upload size={15} /> Replace QR</button>
                        <button type="button" role="menuitem" disabled={isUploadingUpiQr} onClick={() => { setIsQrMenuOpen(false); void handleRemoveUpiQr(); }} className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50"><Trash2 size={15} /> Remove</button>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-7 text-center">
                  <QrCode size={30} className="text-slate-400" />
                  <p className="text-sm font-bold text-slate-700">No UPI QR image uploaded</p>
                  <p className="text-xs text-slate-500">Upload the static QR image provided by your UPI app.</p>
                  <button type="button" onClick={() => upiQrInputRef.current?.click()} disabled={isUploadingUpiQr} className="mt-2 inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#155dfc] px-4 py-2 text-sm font-bold text-white disabled:opacity-50"><Upload size={15} /> Upload QR image</button>
                </div>
              )}
              <input ref={upiQrInputRef} type="file" accept="image/png,image/jpeg" className="hidden" onChange={event => void handleUpiQrFileChange(event)} />
              <p className="text-xs text-slate-500">PNG or JPG · Maximum 3 MB. The QR image is publicly readable so residents can open it without signing in; only your authenticated owner account can upload or remove it.</p>
              {isUploadingUpiQr && <p className="text-xs font-semibold text-blue-600">Updating QR image…</p>}
            </div>
            )}
            <div className="flex justify-end border-t border-slate-100 pt-4">
              <button type="button" onClick={() => void handleSaveUpiSettings()} disabled={isSaving || !hasUpiSettingsChanges} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#155dfc] px-4 py-2 text-sm font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-50"><Save size={15} /> Save UPI settings</button>
            </div>
          </div>
        </motion.section>
      );
    }

    if (activeTab === 'security') {
      return (
        <motion.section key="security" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-[0_20px_60px_-32px_rgba(15,23,42,0.28)]">
          <SectionHeader icon={Lock} eyebrow="Account protection" title="Security" description="Keep your account protected with a verified password change flow." />
          <div className="space-y-7 p-5 sm:p-7">
            <div className="max-w-xl space-y-5">
              <Field label="Current password"><div className="flex flex-col gap-2 sm:flex-row"><input type="password" value={currentPassword} onChange={(e) => { setCurrentPassword(e.target.value); setIsCurrentPasswordVerified(false); }} disabled={isCurrentPasswordVerified} placeholder="Enter your current password" className={cn(fieldClassName, 'sm:flex-1')} /><button type="button" onClick={handleVerifyCurrentPassword} disabled={isVerifyingPassword || isCurrentPasswordVerified || !currentPassword} className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-100 px-5 py-3 text-sm font-extrabold text-slate-700 hover:bg-slate-200 disabled:opacity-50">{isVerifyingPassword ? <Loader2 size={16} className="animate-spin" /> : isCurrentPasswordVerified ? <><Check size={16} className="text-emerald-600" /> Verified</> : 'Verify'}</button></div></Field>
              <AnimatePresence>{isCurrentPasswordVerified && <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} className="space-y-5"><Field label="New password"><input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="At least 6 characters" className={fieldClassName} /></Field><Field label="Confirm new password"><input type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="Repeat your new password" className={fieldClassName} /></Field></motion.div>}</AnimatePresence>
            </div>
            <div className="flex flex-col gap-3 border-t border-slate-100 pt-6 sm:flex-row"><button type="button" onClick={handlePasswordChange} disabled={isChangingPassword || !isCurrentPasswordVerified || !newPassword || !confirmPassword} className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#155dfc] px-5 py-3 text-sm font-extrabold text-white shadow-lg shadow-[#155dfc]/20 hover:bg-[#104bc9] disabled:cursor-not-allowed disabled:opacity-50">{isChangingPassword && <Loader2 size={16} className="animate-spin" />}{isChangingPassword ? 'Updating...' : 'Change password'}</button><button onClick={() => setShowLogoutModal(true)} className="inline-flex items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-5 py-3 text-sm font-extrabold text-rose-600 hover:bg-rose-100"><LogOut size={16} /> Log out account</button></div>
          </div>
        </motion.section>
      );
    }

    return (
      <motion.section key="support" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-[0_20px_60px_-32px_rgba(15,23,42,0.28)]">
        <SectionHeader icon={HelpCircle} eyebrow="Workspace utilities" title="Data & support" description="Take your data with you or get help when you need it." />
        <div className="grid gap-4 p-5 sm:grid-cols-2 sm:p-7">{[['Residents CSV', 'Export your resident directory'], ['Payments CSV', 'Download payment history'], ['Join requests', 'Save recent join requests']].map(([label, description]) => <button key={label} onClick={() => handleExport(label)} className="group flex items-center gap-4 rounded-2xl border border-slate-200 p-4 text-left transition hover:border-[#155dfc]/25 hover:bg-[#155dfc]/5"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-500 group-hover:bg-[#155dfc]/10 group-hover:text-[#155dfc]"><Download size={17} /></div><div className="min-w-0 flex-1"><p className="text-sm font-extrabold text-slate-800">{label}</p><p className="mt-1 text-xs text-slate-500">{description}</p></div><ChevronRight size={16} className="text-slate-300 group-hover:text-[#155dfc]" /></button>)}<button onClick={openSupportModal} className="group flex items-center gap-4 rounded-2xl border border-[#155dfc]/20 bg-[#155dfc]/5 p-4 text-left transition hover:bg-[#155dfc]/10"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#155dfc]/10 text-[#155dfc]"><CircleHelp size={17} /></div><div className="flex-1"><p className="text-sm font-extrabold text-[#0d3a9e]">Contact support</p><p className="mt-1 text-xs text-[#155dfc]/70">We are here to help</p></div><ChevronRight size={16} className="text-[#155dfc]/60" /></button></div>
      </motion.section>
    );
  };

  return (
    <div className="min-h-full min-w-0 bg-slate-100/60 p-3 pb-4 sm:p-4 md:p-8 lg:pb-12">
      <div className="mx-auto max-w-7xl">
        <header className="mb-5 flex flex-col gap-4 md:mb-8 md:flex-row md:items-end md:justify-between">
          <div><h1 className="text-xl font-black tracking-[-0.04em] text-slate-950 sm:text-2xl">Settings</h1></div>
          <div className="flex flex-wrap gap-2"><button onClick={() => navigate(ROUTES.subscription.path)} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#155dfc]/20 bg-white px-4 py-2.5 text-sm font-extrabold text-[#155dfc] shadow-sm hover:bg-[#155dfc]/10"><CreditCard size={16} /> Subscription</button>{session?.user?.app_metadata?.platform_role === 'admin' && <button onClick={() => navigate(ROUTES.adminSubscriptions.path)} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-extrabold text-slate-600 shadow-sm hover:bg-slate-50"><ShieldCheck size={16} /> Admin</button>}</div>
        </header>

        <div className="grid gap-6 lg:grid-cols-[250px_minmax(0,1fr)] lg:items-start">
          <aside className="sticky top-0 z-10 min-w-0 rounded-3xl border border-slate-200/80 bg-white p-2 shadow-[0_20px_60px_-32px_rgba(15,23,42,0.24)] lg:top-6">
            <div className="hidden px-4 pb-3 pt-3 lg:block"><p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-slate-400">Manage workspace</p></div>
            <nav aria-label="Settings sections" className="flex min-w-0 gap-1 overflow-x-auto overscroll-x-contain no-scrollbar lg:block">
              {TABS.map(({ id, label, icon: Icon }) => <button key={id} aria-label={label} title={label} onClick={() => setActiveTab(id)} className={cn('group flex min-w-max items-center gap-3 border-l-2 px-3 py-3 text-left text-sm font-extrabold transition lg:mb-1 lg:w-full', activeTab === id ? 'border-[#155dfc] bg-[#155dfc]/10 text-[#155dfc]' : 'border-transparent text-slate-500 hover:bg-slate-50 hover:text-slate-900')}><Icon size={18} className={cn('shrink-0', activeTab === id ? 'text-[#155dfc]' : 'text-slate-400 group-hover:text-slate-600')} /><span>{label}</span></button>)}
            </nav>
          </aside>
          <main className="min-w-0"><AnimatePresence mode="wait">{renderContent()}</AnimatePresence><div className="mt-4 flex items-center justify-center gap-2 text-xs font-semibold text-slate-400"><Smartphone size={13} /> Changes are saved securely to your workspace</div></main>
        </div>
      </div>

      <AnimatePresence>{isSaving && <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 16 }} className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-full bg-slate-900 px-5 py-3 text-sm font-bold text-white shadow-2xl lg:bottom-6"><Loader2 size={16} className="animate-spin text-[#7da8ff]" /> Saving changes...</motion.div>}</AnimatePresence>
      <AnimatePresence>{showLogoutModal && <><motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-sm" onClick={() => setShowLogoutModal(false)} /><motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }} className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-3xl bg-white shadow-2xl"><div className="p-7 text-center"><div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-50 text-rose-600"><LogOut size={24} /></div><h3 className="text-xl font-black text-slate-900">Log out of Hostelrr?</h3><p className="mt-2 text-sm leading-6 text-slate-500">You can sign back in anytime to continue managing your property.</p><div className="mt-6 flex gap-3"><button onClick={() => setShowLogoutModal(false)} className="flex-1 rounded-xl bg-slate-100 py-3 text-sm font-extrabold text-slate-700 hover:bg-slate-200">Cancel</button><button onClick={confirmLogout} className="flex-1 rounded-xl bg-rose-600 py-3 text-sm font-extrabold text-white hover:bg-rose-700">Log out</button></div></div></motion.div></>}</AnimatePresence>
                 {renderEditTemplateModal()}
    </div>
  );
}
