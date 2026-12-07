import React from 'react';
import { BedDouble, ChevronRight, DoorOpen, Layers, Loader2, Save, Users } from 'lucide-react';
import { toast } from 'sonner';
import { useApp } from '../context/AppContext';
import { addDaysToDateOnly, cn, getTodayIST } from '../lib/utils';

type ResidentDraft = {
  name: string;
  phone: string;
  rent: string;
  stayTime: string;
  joinDate: string;
  emergencyPhone: string;
  aadhar: string;
  state: string;
  country: string;
  deposit: string;
  reserved: boolean;
};

const inputClass = 'w-full min-w-28 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm text-slate-800 outline-none focus:border-[#155dfc]';
const emptyDraft = (room: { beds: Array<{ id: string; status: string }>; baseRent?: number }, today: string, rent: number): ResidentDraft => ({
  name: '', phone: '', rent: String(rent || room.baseRent || ''), stayTime: '', joinDate: today,
  emergencyPhone: '', aadhar: '', state: '', country: 'India', deposit: '', reserved: false,
});

export default function PropertyResidentsList() {
  const { floors, residents, hostelProfile, securityDeposit, sharingRentMap, addResidentsBulk } = useApp();
  const [drafts, setDrafts] = React.useState<Record<string, ResidentDraft>>({});
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = React.useState(false);
  const [saveProgress, setSaveProgress] = React.useState({ completed: 0, total: 0 });
  const [expandedFloorIds, setExpandedFloorIds] = React.useState<Set<string>>(() => new Set());
  const [expandedRoomIds, setExpandedRoomIds] = React.useState<Set<string>>(() => new Set());
  const [activeBedId, setActiveBedId] = React.useState<string | null>(null);
  const today = React.useMemo(() => getTodayIST(), []);
  const collectsDeposit = Boolean(hostelProfile?.collectSecurityDeposit ?? Number(hostelProfile?.security_deposit ?? securityDeposit) > 0);

  const vacantBeds = React.useMemo(() => floors.flatMap(floor => floor.rooms.flatMap(room => room.beds
    .filter(bed => bed.status === 'vacant')
    .map(bed => ({ floor, room, bed })))), [floors]);
  const floorGroups = React.useMemo(() => floors.map(floor => ({
    floor,
    rooms: floor.rooms.map(room => ({ room, beds: room.beds.filter(bed => bed.status === 'vacant') }))
      .filter(group => group.beds.length > 0),
  })), [floors]);

  React.useEffect(() => {
    setDrafts(current => {
      const next: Record<string, ResidentDraft> = {};
      vacantBeds.forEach(({ bed, room }) => {
        next[bed.id] = current[bed.id] || emptyDraft(room, today, sharingRentMap[room.beds.length] || 0);
      });
      return next;
    });
  }, [vacantBeds, sharingRentMap, today]);

  const updateDraft = (bedId: string, field: keyof ResidentDraft, value: string | boolean) => {
    setDrafts(current => ({ ...current, [bedId]: { ...current[bedId], [field]: value } }));
    setErrors(current => {
      if (!current[bedId]) return current;
      const next = { ...current };
      delete next[bedId];
      return next;
    });
  };

  const saveResidents = async () => {
    const existingPhones = new Set(residents
      .filter(resident => ['active', 'reserved'].includes(resident.status || 'active'))
      .map(resident => String(resident.phone || '').replace(/\D/g, '').slice(-10)));
    const seenPhones = new Set<string>();
    const nextErrors: Record<string, string> = {};
    const items: Array<{ bedId: string; roomId: string; residentData: any; isReserved: boolean }> = [];

    vacantBeds.forEach(({ floor, room, bed }) => {
      const draft = drafts[bed.id];
      if (!draft) return;
      const started = Boolean(draft.name.trim() || draft.phone.trim() || draft.stayTime.trim()
        || draft.emergencyPhone.trim() || draft.aadhar.trim() || draft.state.trim() || draft.deposit.trim() || draft.reserved);
      if (!started) return;

      const phone = draft.phone.replace(/\D/g, '').slice(-10);
      const emergencyPhone = draft.emergencyPhone.replace(/\D/g, '').slice(0, 10);
      if (!draft.name.trim()) nextErrors[bed.id] = 'Name is required.';
      else if (phone.length !== 10) nextErrors[bed.id] = 'Phone must have 10 digits.';
      else if (existingPhones.has(phone) || seenPhones.has(phone)) nextErrors[bed.id] = 'Phone already used by another resident.';
      else if (draft.rent.trim() === '' || !Number.isInteger(Number(draft.rent)) || Number(draft.rent) < 0) nextErrors[bed.id] = 'Enter a valid monthly rent.';
      else if (draft.stayTime && (!Number.isInteger(Number(draft.stayTime)) || Number(draft.stayTime) < 1)) nextErrors[bed.id] = 'Stay time must be a whole number of days.';
      else if (draft.emergencyPhone && emergencyPhone.length !== 10) nextErrors[bed.id] = 'Emergency contact must have 10 digits.';
      else if (!draft.joinDate) nextErrors[bed.id] = 'Joining date is required.';
      if (nextErrors[bed.id]) return;

      seenPhones.add(phone);
      const stayDays = Number(draft.stayTime);
      items.push({
        bedId: bed.id,
        roomId: room.id,
        isReserved: draft.reserved,
        residentData: {
          name: draft.name.trim(), phone, rent: Number(draft.rent), stayTime: stayDays > 0 ? String(stayDays) : '',
          joinDate: draft.joinDate,
          vacatingDate: !draft.reserved && stayDays > 0 ? addDaysToDateOnly(draft.joinDate, stayDays) : undefined,
          securityDeposit: Number(draft.deposit) || 0, isDepositPaid: false,
          emergencyPhone, aadhar: draft.aadhar.trim(),
          state: draft.state.trim(), country: draft.country.trim() || 'India', roomId: room.id, bedId: bed.id,
          floorId: floor.id,
        },
      });
    });

    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      toast.error(`Fix ${Object.keys(nextErrors).length} highlighted row${Object.keys(nextErrors).length === 1 ? '' : 's'} first.`);
      return;
    }
    if (items.length === 0) {
      toast.error('Fill at least one resident row first.');
      return;
    }

    setIsSaving(true);
    setSaveProgress({ completed: 0, total: items.length });
    try {
      const results = await addResidentsBulk(items, completed => setSaveProgress({ completed, total: items.length }));
      setErrors(Object.fromEntries(results.filter(result => !result.success).map(result => [result.bedId, result.error || 'Could not add resident.'])));
    } finally {
      setIsSaving(false);
    }
  };

  const filledCount = vacantBeds.filter(({ bed }) => {
    const draft = drafts[bed.id];
    return draft && Boolean(draft.name.trim() || draft.phone.trim() || draft.stayTime.trim()
      || draft.emergencyPhone.trim() || draft.aadhar.trim() || draft.state.trim() || draft.deposit.trim() || draft.reserved);
  }).length;

  const tableHeaders = ['Bed', 'Name *', 'Phone *', 'Monthly rent *', 'Stay Time (Days)', 'Joining date', 'Emergency contact', 'Aadhaar', 'State', 'Country', ...(collectsDeposit ? ['Security deposit'] : []), 'Reserve bed'];
  const renderResidentRow = ({ floor, room, bed }: typeof vacantBeds[number], autoFocusName = false) => {
    const draft = drafts[bed.id] || emptyDraft(room, today, sharingRentMap[room.beds.length] || 0);
    const active = activeBedId === bed.id;
    return <tr key={bed.id} onFocusCapture={() => setActiveBedId(bed.id)} className={cn(errors[bed.id] ? 'bg-rose-50/60' : active ? 'bg-blue-50/70' : 'bg-white', active && 'ring-2 ring-inset ring-[#155dfc]/40')}>
      <td className="whitespace-nowrap px-3 py-2"><span className={cn('inline-flex rounded-md px-2 py-1 font-bold', active ? 'bg-blue-100 text-blue-800' : 'text-slate-800')}>{bed.name}</span>{errors[bed.id] && <p className="mt-1 max-w-40 whitespace-normal text-[11px] font-semibold text-rose-600">{errors[bed.id]}</p>}</td>
      <td className="px-2 py-2"><input autoFocus={autoFocusName} aria-label={`Name for ${room.number} bed ${bed.name}`} value={draft.name} onChange={event => updateDraft(bed.id, 'name', event.target.value)} className={inputClass} placeholder="Resident name" /></td>
      <td className="px-2 py-2"><input aria-label={`Phone for ${room.number} bed ${bed.name}`} type="tel" inputMode="numeric" maxLength={10} value={draft.phone} onChange={event => updateDraft(bed.id, 'phone', event.target.value.replace(/\D/g, '').slice(-10))} className={inputClass} placeholder="10 digits" /></td>
      <td className="px-2 py-2"><input aria-label={`Monthly rent for ${room.number} bed ${bed.name}`} type="number" min="0" step="1" value={draft.rent} onChange={event => updateDraft(bed.id, 'rent', event.target.value)} className={inputClass} placeholder="₹" /></td>
      <td className="px-2 py-2"><input aria-label={`Stay time for ${room.number} bed ${bed.name}`} type="number" min="1" step="1" value={draft.stayTime} onChange={event => updateDraft(bed.id, 'stayTime', event.target.value)} className={inputClass} placeholder="Days" /></td>
      <td className="px-2 py-2"><input aria-label={`Joining date for ${room.number} bed ${bed.name}`} type="date" value={draft.joinDate} onChange={event => updateDraft(bed.id, 'joinDate', event.target.value)} className={inputClass} /></td>
      <td className="px-2 py-2"><input aria-label={`Emergency contact for ${room.number} bed ${bed.name}`} type="tel" inputMode="numeric" maxLength={10} value={draft.emergencyPhone} onChange={event => updateDraft(bed.id, 'emergencyPhone', event.target.value.replace(/\D/g, '').slice(-10))} className={inputClass} placeholder="Optional" /></td>
      <td className="px-2 py-2"><input aria-label={`Aadhaar for ${room.number} bed ${bed.name}`} value={draft.aadhar} onChange={event => updateDraft(bed.id, 'aadhar', event.target.value)} className={inputClass} placeholder="Optional" /></td>
      <td className="px-2 py-2"><input aria-label={`State for ${room.number} bed ${bed.name}`} value={draft.state} onChange={event => updateDraft(bed.id, 'state', event.target.value)} className={inputClass} placeholder="Optional" /></td>
      <td className="px-2 py-2"><input aria-label={`Country for ${room.number} bed ${bed.name}`} value={draft.country} onChange={event => updateDraft(bed.id, 'country', event.target.value)} className={inputClass} /></td>
      {collectsDeposit && <td className="px-2 py-2"><input aria-label={`Security deposit for ${room.number} bed ${bed.name}`} type="number" min="0" value={draft.deposit} onChange={event => updateDraft(bed.id, 'deposit', event.target.value)} className={inputClass} placeholder="Optional" /></td>}
      <td className="px-3 py-2 text-center"><input aria-label={`Reserve bed for ${room.number} bed ${bed.name}`} type="checkbox" checked={draft.reserved} onChange={event => updateDraft(bed.id, 'reserved', event.target.checked)} className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500" /></td>
    </tr>;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-2xl border border-blue-100 bg-blue-50/60 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-blue-600"><Users size={18} /></div>
          <div><h3 className="text-sm font-extrabold text-slate-900">Add residents to vacant beds</h3><p className="mt-1 text-xs leading-5 text-slate-600">Open a floor and room. Fill any number of changed rows; only residents with details are saved.</p></div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-500">{filledCount} rows ready</span>
          <button type="button" disabled={isSaving || filledCount === 0} onClick={() => void saveResidents()} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#155dfc] px-4 py-2 text-sm font-extrabold text-white hover:bg-[#104bc9] disabled:cursor-not-allowed disabled:opacity-50">
            {isSaving ? <><Loader2 size={15} className="animate-spin" />Saving {saveProgress.completed}/{saveProgress.total}</> : <><Save size={15} />Save changes</>}
          </button>
        </div>
      </div>

      {vacantBeds.length === 0 ? <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">No vacant beds found. Set up rooms and beds first.</div> : (
        <fieldset disabled={isSaving} className="min-w-0">
        <div className="space-y-3">
          {floorGroups.map(({ floor, rooms }) => {
            const floorOpen = expandedFloorIds.has(floor.id);
            const vacantCount = rooms.reduce((count, room) => count + room.beds.length, 0);
            return <section key={floor.id} className="overflow-hidden rounded-2xl border border-slate-200">
              <button type="button" aria-expanded={floorOpen} onClick={() => setExpandedFloorIds(current => { const next = new Set(current); next.has(floor.id) ? next.delete(floor.id) : next.add(floor.id); return next; })} className={cn('flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#155dfc]', floorOpen ? 'bg-blue-50 text-blue-800' : 'bg-slate-50 text-slate-700 hover:bg-slate-100')}>
                <span className="flex min-w-0 items-center gap-2.5 text-sm font-extrabold"><ChevronRight size={16} className={cn('shrink-0 transition-transform', floorOpen && 'rotate-90')} /><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#155dfc]/10 text-[#155dfc]"><Layers size={15} strokeWidth={2.2} /></span><span className="truncate">{floor.name}</span></span>
                <span className="flex shrink-0 items-center gap-1.5">
                  <span className="hidden items-center gap-1 rounded-full bg-white px-2 py-1 text-[11px] font-bold text-slate-600 ring-1 ring-inset ring-slate-200 sm:inline-flex"><DoorOpen size={12} className="text-violet-600" /> {rooms.length} rooms</span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-1 text-[11px] font-bold text-slate-600 ring-1 ring-inset ring-slate-200"><BedDouble size={12} /> {vacantCount} vacant</span>
                </span>
              </button>
              {floorOpen && <div className="space-y-2 p-3">
                {rooms.length === 0 ? <p className="px-2 py-3 text-sm text-slate-500">No vacant beds on this floor.</p> : rooms.map(({ room, beds }) => {
                  const roomOpen = expandedRoomIds.has(room.id);
                  return <section key={room.id} className="overflow-hidden rounded-xl border border-slate-200">
                    <button type="button" aria-expanded={roomOpen} onClick={() => setExpandedRoomIds(current => { const next = new Set(current); next.has(room.id) ? next.delete(room.id) : next.add(room.id); return next; })} className={cn('flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#155dfc]', roomOpen ? 'bg-blue-50 text-blue-800' : 'text-slate-700 hover:bg-slate-50')}>
                      <span className="flex min-w-0 items-center gap-2 text-sm font-bold"><ChevronRight size={14} className={cn('shrink-0 transition-transform', roomOpen && 'rotate-90')} /><span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-violet-50 text-violet-600"><DoorOpen size={13} strokeWidth={2.2} /></span><span className="truncate">Room {room.number}</span></span>
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white px-2 py-1 text-[11px] font-bold text-slate-600 ring-1 ring-inset ring-slate-200"><BedDouble size={12} /> {beds.length} vacant</span>
                    </button>
                    {roomOpen && <div className="overflow-x-auto border-t border-slate-100">
                      <table className="min-w-[1850px] w-full border-collapse text-left">
                        <thead className="bg-white text-[11px] font-extrabold uppercase tracking-wide text-slate-500"><tr>{tableHeaders.map(label => <th key={label} className="border-b border-slate-200 px-3 py-3">{label}</th>)}</tr></thead>
                        <tbody className="divide-y divide-slate-100">{beds.map((bed, index) => renderResidentRow({ floor, room, bed }, index === 0))}</tbody>
                      </table>
                    </div>}
                  </section>;
                })}
              </div>}
            </section>;
          })}
        </div>
        </fieldset>
      )}
    </div>
  );
}
