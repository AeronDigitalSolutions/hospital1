'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';

type ViewDepartment = { id: string; code: string; name: string; type: string; desc: string; isActive: boolean };
type ViewDoctor = { id: string; name: string; regNo: string; dept: string; spec: string; room: string; fee: number; isActive: boolean };
type ViewBed = { id: string; code: string; ward: string; room: string; type: string; status: string; rate: number };
type ViewInvestigation = { id: string; code: string; name: string; cat: string; sample: string; tat: string; dept: string };
type ViewMedicine = { id: string; code: string; generic: string; brand: string; form: string; strength: string; isNarcotic: boolean; isAntibiotic: boolean };
type ViewTariff = { id: string; code: string; name: string; target: string; stdPrice: number; pmjayPrice: number; rateType: string };
type ViewScheme = { id: string; code: string; name: string; agency: string; cap: string; status: string };
import { ProtectedRoute } from '../../../components/ProtectedRoute';
import { SYSTEM_PERMISSIONS } from '@chikitsaalye/types';
import {
  Building2,
  Users,
  Bed,
  Stethoscope,
  FlaskConical,
  Pill,
  FileText,
  CreditCard,
  ShieldCheck,
  Search,
  Plus,
  RefreshCw,
  CheckCircle2,
  Clock,
  Sparkles,
  Layers,
  ChevronRight,
  Filter,
  DollarSign,
  Info,
  Check,
  Copy,
} from 'lucide-react';

// Domain tabs definition
type DomainTab =
  | 'departments'
  | 'staff_doctors'
  | 'wards_beds'
  | 'services_procedures'
  | 'investigations'
  | 'medicines'
  | 'diagnoses'
  | 'tariffs'
  | 'schemes';

export default function MasterDataPage() {
  const [activeTab, setActiveTab] = useState<DomainTab>('departments');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const { apiFetch, hasPermission } = useAuth();
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [departments, setDepartments] = useState<ViewDepartment[]>([]);
  const [doctors, setDoctors] = useState<ViewDoctor[]>([]);
  const [beds, setBeds] = useState<ViewBed[]>([]);
  const [investigations, setInvestigations] = useState<ViewInvestigation[]>([]);
  const [medicines, setMedicines] = useState<ViewMedicine[]>([]);
  const [tariffs, setTariffs] = useState<ViewTariff[]>([]);
  const [schemes, setSchemes] = useState<ViewScheme[]>([]);

  // Everything on this page is read from, and written to, the master-data API.
  const loadAll = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const get = async (path: string) => {
        const res = await apiFetch(`/api/v1/master-data/${path}`);
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json.error?.message || `Could not load ${path}`);
        return json.data as any[];
      };
      const [depts, docs, staff, wards, rooms, bedRows, invs, meds, trfs, schs, services, procedures] = await Promise.all([
        get('departments'),
        get('doctors'),
        get('staff'),
        get('wards'),
        get('rooms'),
        get('beds'),
        get('investigations'),
        get('medicines'),
        get('tariffs'),
        get('schemes'),
        get('services'),
        get('procedures'),
      ]);
      const byId = <T extends { id: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]));
      const deptById = byId(depts);
      const staffById = byId(staff);
      const wardById = byId(wards);
      const roomById = byId(rooms);
      const invById = byId(invs);
      const srvById = byId(services);
      const procById = byId(procedures);

      setDepartments(
        depts.map((d) => ({ id: d.id, code: d.code, name: d.name, type: d.type, desc: d.description || '', isActive: d.isActive }))
      );
      setDoctors(
        docs.map((d) => {
          const st: any = staffById.get(d.staffProfileId);
          return {
            id: d.id,
            name: st ? `${st.designation} (${st.staffCode})` : d.staffProfileId,
            regNo: d.medicalCouncilRegistrationNumber,
            dept: (deptById.get(d.departmentId) as any)?.name || d.departmentId,
            spec: d.specialization,
            room: d.opdRoomNumber || '—',
            fee: Number(d.consultationFee),
            isActive: d.isActive,
          };
        })
      );
      setBeds(
        bedRows.map((b) => ({
          id: b.id,
          code: b.code,
          ward: (wardById.get(b.wardId) as any)?.name || b.wardId,
          room: (roomById.get(b.roomId) as any)?.name || b.roomId,
          type: b.bedType,
          status: b.status,
          rate: Number(b.dailyRate),
        }))
      );
      setInvestigations(
        invs.map((i) => ({
          id: i.id,
          code: i.code,
          name: i.name,
          cat: i.category,
          sample: i.sampleType === 'NOT_APPLICABLE' ? 'N/A' : i.sampleType,
          tat: `${i.turnaroundHours} Hours`,
          dept: (deptById.get(i.departmentId) as any)?.name || '—',
        }))
      );
      setMedicines(
        meds.map((m) => ({
          id: m.id,
          code: m.code,
          generic: m.genericName,
          brand: m.brandName || '—',
          form: m.dosageForm,
          strength: `${m.strength} ${m.unit}`,
          isNarcotic: Boolean(m.isNarcotic),
          isAntibiotic: /antibiotic/i.test(m.therapeuticCategory || ''),
        }))
      );
      setTariffs(
        trfs.map((t) => {
          const target = t.investigationId
            ? `Investigation: ${(invById.get(t.investigationId) as any)?.code || t.investigationId}`
            : t.procedureId
            ? `Procedure: ${(procById.get(t.procedureId) as any)?.code || t.procedureId}`
            : `Service: ${(srvById.get(t.serviceId) as any)?.code || t.serviceId}`;
          return {
            id: t.id,
            code: t.code,
            name: t.name,
            target,
            stdPrice: Number(t.standardPrice),
            pmjayPrice: Number(t.schemePrice),
            rateType: t.rateType,
          };
        })
      );
      setSchemes(
        schs.map((s) => ({
          id: s.id,
          code: s.code,
          name: s.name,
          agency: s.nodalAgency,
          cap: s.coverageCap ? `₹${Number(s.coverageCap).toLocaleString('en-IN')}` : '—',
          status: s.isActive ? 'ACTIVE' : 'INACTIVE',
        }))
      );
    } catch (e: any) {
      setLoadError(e.message);
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleCopyCode = (code: string) => {
    navigator.clipboard?.writeText(code);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 2000);
  };

  const handleBedStatusCycle = async (bedId: string) => {
    const cycleMap: Record<string, string> = {
      AVAILABLE: 'OCCUPIED',
      OCCUPIED: 'CLEANING',
      CLEANING: 'AVAILABLE',
      RESERVED: 'OCCUPIED',
      MAINTENANCE: 'CLEANING',
    };
    const bed = beds.find((b) => b.id === bedId);
    if (!bed || !hasPermission(SYSTEM_PERMISSIONS.BED_STATUS_UPDATE)) return;
    const next = cycleMap[bed.status] || 'AVAILABLE';
    const res = await apiFetch(`/api/v1/master-data/beds/${encodeURIComponent(bedId)}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: next, reason: 'Updated from master data console' }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.success) {
      setLoadError(json.error?.message || 'Bed status was not updated');
      return;
    }
    setBeds((prev) => prev.map((b) => (b.id === bedId ? { ...b, status: json.data.status } : b)));
  };

  return (
    <ProtectedRoute requiredPermissions={[SYSTEM_PERMISSIONS.MASTER_DATA_READ]}>
      <div className="min-h-screen bg-slate-50 text-slate-800 p-6 md:p-8 space-y-6">
        {loadError && (
          <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm">
            {loadError}
          </div>
        )}
        {loading && (
          <div role="status" className="text-sm text-slate-500">
            Loading master data…
          </div>
        )}
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 pb-5">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded text-[11px] font-bold uppercase tracking-wider bg-indigo-50 text-indigo-700 border border-indigo-200">
                Single Source of Truth
              </span>
              <span className="text-xs text-slate-400">•</span>
              <span className="text-xs text-slate-500 font-medium">UPUMS Central Data Registry</span>
            </div>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight mt-1 flex items-center gap-2.5">
              <Building2 className="w-7 h-7 text-indigo-600" />
              Central Master Data Management
            </h1>
            <p className="text-xs text-slate-500 mt-1 max-w-2xl">
              Canonical taxonomy and catalog registry powering OPD, IPD, Emergency, Diagnostics, Pharmacy, and Tariff Schemas.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={() => loadAll()}
              className="px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-lg text-xs font-semibold shadow-sm flex items-center gap-1.5 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5 text-slate-500" />
              Refresh
            </button>
            <button
              onClick={() => alert('New Master Data registration modal. Protected by MASTER_DATA.CREATE.')}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold shadow-sm flex items-center gap-1.5 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Master Record
            </button>
          </div>
        </div>

        {/* Global Summary Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
          <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-medium">Departments</span>
              <Building2 className="w-4 h-4 text-indigo-600" />
            </div>
            <div className="text-xl font-bold text-slate-900 mt-1">{departments.length}</div>
            <span className="text-[10px] text-emerald-600 font-medium">100% Operational</span>
          </div>

          <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-medium">Clinical Faculty</span>
              <Users className="w-4 h-4 text-blue-600" />
            </div>
            <div className="text-xl font-bold text-slate-900 mt-1">{doctors.length}</div>
            <span className="text-[10px] text-blue-600 font-medium">Credentialed Specialists</span>
          </div>

          <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-medium">Beds (Live)</span>
              <Bed className="w-4 h-4 text-purple-600" />
            </div>
            <div className="text-xl font-bold text-slate-900 mt-1">{beds.length}</div>
            <span className="text-[10px] text-purple-600 font-medium">
              {beds.filter((b) => b.status === 'AVAILABLE').length} Available
            </span>
          </div>

          <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-medium">Lab & Radiology</span>
              <FlaskConical className="w-4 h-4 text-teal-600" />
            </div>
            <div className="text-xl font-bold text-slate-900 mt-1">{investigations.length}</div>
            <span className="text-[10px] text-teal-600 font-medium">Standard Turnarounds</span>
          </div>

          <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-medium">Medicines</span>
              <Pill className="w-4 h-4 text-amber-600" />
            </div>
            <div className="text-xl font-bold text-slate-900 mt-1">{medicines.length}</div>
            <span className="text-[10px] text-amber-600 font-medium">Formulary Mapped</span>
          </div>

          <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-medium">Tariff Packages</span>
              <CreditCard className="w-4 h-4 text-rose-600" />
            </div>
            <div className="text-xl font-bold text-slate-900 mt-1">{tariffs.length}</div>
            <span className="text-[10px] text-rose-600 font-medium">PMJAY & Standard Rates</span>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-200 pb-2">
          {[
            { id: 'departments', label: 'Departments', icon: Building2 },
            { id: 'staff_doctors', label: 'Doctors & Staff', icon: Users },
            { id: 'wards_beds', label: 'Wards & Beds', icon: Bed },
            { id: 'investigations', label: 'Diagnostics / Labs', icon: FlaskConical },
            { id: 'medicines', label: 'Medicines', icon: Pill },
            { id: 'tariffs', label: 'Tariffs & Pricing', icon: CreditCard },
            { id: 'schemes', label: 'Govt Schemes & Insurance', icon: ShieldCheck },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => {
                  setActiveTab(tab.id as DomainTab);
                  setSearchQuery('');
                }}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                  isActive
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Search & Action Bar */}
        <div className="flex items-center justify-between gap-4 bg-white p-3 rounded-xl border border-slate-200">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`Search ${activeTab.replace('_', ' ')} by code or name...`}
              className="w-full pl-9 pr-4 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white text-slate-800"
            />
          </div>
          <div className="text-xs text-slate-500 font-medium flex items-center gap-2">
            <Info className="w-3.5 h-3.5 text-slate-400" />
            Click code to copy canonical reference
          </div>
        </div>

        {/* Tab 1: Departments */}
        {activeTab === 'departments' && (
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm text-slate-900">Hospital Departments & Clinical Units</h3>
                <p className="text-xs text-slate-500">Core organizational units referenced by all encounters, wards, and services.</p>
              </div>
              <span className="text-xs font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded">
                {departments.length} Departments Registered
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="p-3">Code</th>
                    <th className="p-3">Department Name</th>
                    <th className="p-3">Type</th>
                    <th className="p-3">Clinical Scope</th>
                    <th className="p-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {departments
                    .filter((d) => d.name.toLowerCase().includes(searchQuery.toLowerCase()) || d.code.toLowerCase().includes(searchQuery.toLowerCase()))
                    .map((dept) => (
                      <tr key={dept.id} className="hover:bg-slate-50 transition-colors">
                        <td className="p-3">
                          <button
                            onClick={() => handleCopyCode(dept.code)}
                            className="font-mono text-indigo-700 font-bold hover:underline flex items-center gap-1.5"
                          >
                            {dept.code}
                            {copiedCode === dept.code ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3 text-slate-400" />}
                          </button>
                        </td>
                        <td className="p-3 font-semibold text-slate-900">{dept.name}</td>
                        <td className="p-3">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            dept.type === 'CLINICAL' ? 'bg-blue-50 text-blue-700' :
                            dept.type === 'DIAGNOSTIC' ? 'bg-teal-50 text-teal-700' :
                            'bg-slate-100 text-slate-700'
                          }`}>
                            {dept.type}
                          </span>
                        </td>
                        <td className="p-3 text-slate-500">{dept.desc}</td>
                        <td className="p-3">
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded">
                            <CheckCircle2 className="w-3 h-3" /> Active
                          </span>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab 2: Doctors & Staff */}
        {activeTab === 'staff_doctors' && (
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm text-slate-900">Medical Council Registered Faculty & Clinicians</h3>
                <p className="text-xs text-slate-500">Every clinician is mapped to an authenticated user and clinical profile.</p>
              </div>
              <span className="text-xs font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded">
                {doctors.length} Doctors Registered
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="p-3">Registration No.</th>
                    <th className="p-3">Doctor Name</th>
                    <th className="p-3">Department</th>
                    <th className="p-3">Specialization</th>
                    <th className="p-3">OPD Room</th>
                    <th className="p-3">Consult Fee</th>
                    <th className="p-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {doctors
                    .filter((d) => d.name.toLowerCase().includes(searchQuery.toLowerCase()) || d.regNo.toLowerCase().includes(searchQuery.toLowerCase()))
                    .map((doc) => (
                      <tr key={doc.id} className="hover:bg-slate-50 transition-colors">
                        <td className="p-3 font-mono font-bold text-slate-900">{doc.regNo}</td>
                        <td className="p-3 font-bold text-slate-900 flex items-center gap-2">
                          <Stethoscope className="w-3.5 h-3.5 text-blue-600" />
                          {doc.name}
                        </td>
                        <td className="p-3">{doc.dept}</td>
                        <td className="p-3 text-indigo-700 font-medium">{doc.spec}</td>
                        <td className="p-3 font-mono text-slate-600">{doc.room}</td>
                        <td className="p-3 font-semibold text-slate-900">₹{doc.fee}</td>
                        <td className="p-3">
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded">
                            <CheckCircle2 className="w-3 h-3" /> Active
                          </span>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab 3: Wards & Beds */}
        {activeTab === 'wards_beds' && (
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm text-slate-900">Inpatient Bed Fleet & Real-Time Status</h3>
                <p className="text-xs text-slate-500">Interactive bed status manager. Click any bed status badge to transition lifecycle state.</p>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold">AVAILABLE</span>
                <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 font-bold">OCCUPIED</span>
                <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-700 font-bold">CLEANING</span>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="p-3">Bed Code</th>
                    <th className="p-3">Ward</th>
                    <th className="p-3">Room / Bay</th>
                    <th className="p-3">Type</th>
                    <th className="p-3">Daily Tariff</th>
                    <th className="p-3">Status (Click to Update)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {beds
                    .filter((b) => b.code.toLowerCase().includes(searchQuery.toLowerCase()) || b.ward.toLowerCase().includes(searchQuery.toLowerCase()))
                    .map((b) => (
                      <tr key={b.id} className="hover:bg-slate-50 transition-colors">
                        <td className="p-3 font-mono font-bold text-slate-900 flex items-center gap-1.5">
                          <Bed className="w-3.5 h-3.5 text-purple-600" />
                          {b.code}
                        </td>
                        <td className="p-3 font-medium text-slate-800">{b.ward}</td>
                        <td className="p-3 text-slate-500">{b.room}</td>
                        <td className="p-3">
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-700">
                            {b.type}
                          </span>
                        </td>
                        <td className="p-3 font-semibold text-slate-900">₹{b.rate} / day</td>
                        <td className="p-3">
                          <button
                            onClick={() => handleBedStatusCycle(b.id)}
                            title="Click to transition status"
                            className={`px-2.5 py-1 rounded text-[11px] font-bold border transition-transform active:scale-95 cursor-pointer ${
                              b.status === 'AVAILABLE' ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100' :
                              b.status === 'OCCUPIED' ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100' :
                              'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'
                            }`}
                          >
                            {b.status} ↺
                          </button>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab 4: Investigations */}
        {activeTab === 'investigations' && (
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm text-slate-900">Diagnostic Investigation Master</h3>
                <p className="text-xs text-slate-500">Unified pathology and radiology tests with specimen and turnaround rules.</p>
              </div>
              <span className="text-xs font-bold text-teal-700 bg-teal-50 px-2 py-0.5 rounded">
                {investigations.length} Tests Mapped
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="p-3">Test Code</th>
                    <th className="p-3">Investigation Name</th>
                    <th className="p-3">Category</th>
                    <th className="p-3">Department</th>
                    <th className="p-3">Sample Specimen</th>
                    <th className="p-3">Turnaround Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {investigations
                    .filter((i) => i.name.toLowerCase().includes(searchQuery.toLowerCase()) || i.code.toLowerCase().includes(searchQuery.toLowerCase()))
                    .map((inv) => (
                      <tr key={inv.id} className="hover:bg-slate-50 transition-colors">
                        <td className="p-3 font-mono font-bold text-teal-700">{inv.code}</td>
                        <td className="p-3 font-bold text-slate-900">{inv.name}</td>
                        <td className="p-3">
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-teal-50 text-teal-700">
                            {inv.cat}
                          </span>
                        </td>
                        <td className="p-3 text-slate-600">{inv.dept}</td>
                        <td className="p-3 font-mono text-slate-500">{inv.sample}</td>
                        <td className="p-3 text-slate-700 font-medium flex items-center gap-1">
                          <Clock className="w-3 h-3 text-slate-400" />
                          {inv.tat}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab 5: Medicines */}
        {activeTab === 'medicines' && (
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm text-slate-900">Hospital Pharmacy Formulary</h3>
                <p className="text-xs text-slate-500">Generic drug master with high-alert and narcotic drug scheduling safeguards.</p>
              </div>
              <span className="text-xs font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded">
                {medicines.length} Drugs in Formulary
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="p-3">Drug Code</th>
                    <th className="p-3">Generic Name</th>
                    <th className="p-3">Brand Reference</th>
                    <th className="p-3">Dosage Form</th>
                    <th className="p-3">Strength</th>
                    <th className="p-3">Regulatory Schedule</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {medicines
                    .filter((m) => m.generic.toLowerCase().includes(searchQuery.toLowerCase()) || m.code.toLowerCase().includes(searchQuery.toLowerCase()))
                    .map((med) => (
                      <tr key={med.id} className="hover:bg-slate-50 transition-colors">
                        <td className="p-3 font-mono font-bold text-amber-700">{med.code}</td>
                        <td className="p-3 font-bold text-slate-900">{med.generic}</td>
                        <td className="p-3 text-slate-600">{med.brand}</td>
                        <td className="p-3">
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-700">
                            {med.form}
                          </span>
                        </td>
                        <td className="p-3 font-mono text-slate-700">{med.strength}</td>
                        <td className="p-3">
                          {med.isNarcotic ? (
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-300">
                              NARCOTIC (Schedule X)
                            </span>
                          ) : med.isAntibiotic ? (
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800">
                              ANTIBIOTIC (Schedule H)
                            </span>
                          ) : (
                            <span className="text-slate-400 text-[11px]">Standard Rx</span>
                          )}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab 6: Tariffs & Pricing */}
        {activeTab === 'tariffs' && (
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm text-slate-900">Centralized Tariff & Scheme Schedule</h3>
                <p className="text-xs text-slate-500">Decoupled pricing structure supporting PMJAY, corporate insurance, and cash tariffs.</p>
              </div>
              <span className="text-xs font-bold text-rose-700 bg-rose-50 px-2 py-0.5 rounded">
                Central Pricing Active
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="p-3">Tariff Code</th>
                    <th className="p-3">Tariff Description</th>
                    <th className="p-3">Linked Catalog Entity</th>
                    <th className="p-3">Standard Cash Rate</th>
                    <th className="p-3">PMJAY Package Rate</th>
                    <th className="p-3">Subsidy Delta</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {tariffs
                    .filter((t) => t.name.toLowerCase().includes(searchQuery.toLowerCase()) || t.code.toLowerCase().includes(searchQuery.toLowerCase()))
                    .map((trf) => (
                      <tr key={trf.id} className="hover:bg-slate-50 transition-colors">
                        <td className="p-3 font-mono font-bold text-slate-900">{trf.code}</td>
                        <td className="p-3 font-bold text-slate-900">{trf.name}</td>
                        <td className="p-3 text-indigo-700 font-mono text-[11px]">{trf.target}</td>
                        <td className="p-3 font-semibold text-slate-900">₹{trf.stdPrice}</td>
                        <td className="p-3 font-bold text-emerald-700">₹{trf.pmjayPrice}</td>
                        <td className="p-3 text-emerald-600 font-medium">
                          {trf.stdPrice > trf.pmjayPrice ? `₹${trf.stdPrice - trf.pmjayPrice} subsidized` : 'Standard'}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab 7: Government Schemes */}
        {activeTab === 'schemes' && (
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-sm">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm text-slate-900">Government Schemes & Cashless Providers</h3>
                <p className="text-xs text-slate-500">Universal health coverage programs and insurance TPAs supported at UPUMS.</p>
              </div>
              <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded">
                Cashless Empaneled
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="p-3">Program Code</th>
                    <th className="p-3">Scheme Name</th>
                    <th className="p-3">Nodal Agency / TPA</th>
                    <th className="p-3">Coverage Limit</th>
                    <th className="p-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {schemes
                    .filter((s) => s.name.toLowerCase().includes(searchQuery.toLowerCase()) || s.code.toLowerCase().includes(searchQuery.toLowerCase()))
                    .map((sch) => (
                      <tr key={sch.id} className="hover:bg-slate-50 transition-colors">
                        <td className="p-3 font-mono font-bold text-indigo-700">{sch.code}</td>
                        <td className="p-3 font-bold text-slate-900">{sch.name}</td>
                        <td className="p-3 text-slate-600">{sch.agency}</td>
                        <td className="p-3 font-bold text-emerald-700">{sch.cap}</td>
                        <td className="p-3">
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded">
                            <CheckCircle2 className="w-3 h-3" /> Empaneled
                          </span>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </ProtectedRoute>
  );
}
