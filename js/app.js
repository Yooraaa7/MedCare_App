import { auth, db } from './firebase-config.js';
import {
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/12.0.0/firebase-auth.js';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  serverTimestamp,
  Timestamp,
  query,
  where,
  writeBatch,
  runTransaction
} from 'https://www.gstatic.com/firebasejs/12.0.0/firebase-firestore.js';

const SPECIALTIES = [
  'Cardiology', 'Ear, Nose, & Throat', 'General Surgery', 'Internal Medicine',
  'Obstetrics & Gynaecology', 'Ophthalmology', 'Orthopaedic', 'Paediatric',
  'Psychiatry', 'Dentistry', 'Nephrology', 'Geriatric Medicine'
];

const DEFAULT_SCHEDULE = [{
  dayOfWeek: 'Mon-Fri',
  isClosed: false,
  shifts: [
    { open: '09:00 AM', close: '01:00 PM' },
    { open: '02:00 PM', close: '05:00 PM' }
  ]
}];

const state = {
  doctors: [], appointments: [], users: [], vaccines: [], packages: [],
  unsubscribers: [], confirmHandler: null, currentView: 'dashboardSection'
};

const $ = (id) => document.getElementById(id);
const loginView = $('loginView');
const appView = $('appView');
const modals = {
  doctor: $('doctorModal'),
  doctorArchive: $('doctorArchiveModal'),
  appointment: $('appointmentModal'),
  user: $('userModal'),
  vaccine: $('vaccineModal'),
  package: $('packageModal'),
  confirm: $('confirmModal')
};

function setButtonLoading(button, loading, loadingText = 'Please wait...') {
  if (!button.dataset.originalText) button.dataset.originalText = button.textContent;
  button.disabled = loading;
  button.textContent = loading ? loadingText : button.dataset.originalText;
}

function showToast(message, type = 'success') {
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  $('toastContainer').appendChild(toast);
  window.setTimeout(() => toast.remove(), 3800);
}

const normalise = (value) => String(value ?? '').trim().toLowerCase();
const escapeHtml = (value) => String(value ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#039;');
const csvToArray = (value) => String(value ?? '').split(',').map((item) => item.trim()).filter(Boolean);
const numberValue = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;

function firstPresent(object, keys) {
  for (const key of keys) {
    const value = object?.[key];
    if (value !== undefined && value !== null && String(value).trim() !== '') return value;
  }
  return null;
}

function moneyText(item) {
  const raw = firstPresent(item, ['price', 'fee', 'amount', 'packagePrice', 'vaccinePrice', 'cost', 'deposit']);
  if (raw === null) return '—';
  if (typeof raw === 'string' && /rm|[-–]/i.test(raw)) return escapeHtml(raw);
  const value = Number(raw);
  return Number.isFinite(value) ? `RM ${value.toFixed(2)}` : escapeHtml(raw);
}

function vaccineLocation(item) {
  return firstPresent(item, ['location', 'clinicLocation', 'department', 'venue']) || 'A & E department';
}

function packageLocation(item) {
  const stored = firstPresent(item, ['location', 'clinicLocation', 'department', 'venue']);
  if (stored) return stored;
  const category = normalise(item?.category);
  return category === 'psychowellness' ? '7th Floor (Room 19)' : '7th Floor';
}

function safeDate(value) {
  if (!value) return '—';
  if (typeof value.toDate === 'function') return value.toDate().toLocaleDateString('en-MY');
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toLocaleDateString('en-MY');
}

function dateInputValue(value) {
  if (!value) return '';
  const date = typeof value.toDate === 'function' ? value.toDate() : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function timestampValue(value) {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  return new Date(value).getTime() || 0;
}

function clearSubscriptions() {
  state.unsubscribers.forEach((unsubscribe) => unsubscribe());
  state.unsubscribers = [];
}

async function isAuthorisedAdmin(user) {
  const adminSnapshot = await getDoc(doc(db, 'admins', user.uid));
  return adminSnapshot.exists() && adminSnapshot.data().active !== false;
}

onAuthStateChanged(auth, async (user) => {
  $('loginError').classList.add('hidden');
  if (!user) {
    clearSubscriptions();
    appView.classList.add('hidden');
    loginView.classList.remove('hidden');
    return;
  }
  try {
    if (!(await isAuthorisedAdmin(user))) {
      await signOut(auth);
      throw new Error('This Firebase account is not registered as an active MedCare administrator.');
    }
    $('adminEmail').textContent = user.email ?? 'Administrator';
    loginView.classList.add('hidden');
    appView.classList.remove('hidden');
    subscribeToData();
  } catch (error) {
    $('loginError').textContent = error.message;
    $('loginError').classList.remove('hidden');
  }
});

$('loginForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('loginButton');
  const errorBox = $('loginError');
  errorBox.classList.add('hidden');
  setButtonLoading(button, true, 'Signing in...');
  try {
    await signInWithEmailAndPassword(auth, $('loginEmail').value.trim(), $('loginPassword').value);
  } catch (error) {
    const messages = {
      'auth/invalid-credential': 'Invalid email address or password.',
      'auth/invalid-email': 'Enter a valid email address.',
      'auth/too-many-requests': 'Too many attempts. Try again later.',
      'auth/network-request-failed': 'Network error. Check your internet connection.'
    };
    errorBox.textContent = messages[error.code] ?? 'Unable to sign in. Check the account and try again.';
    errorBox.classList.remove('hidden');
  } finally {
    setButtonLoading(button, false);
  }
});

$('logoutButton').addEventListener('click', () => signOut(auth));

function subscribeToData() {
  clearSubscriptions();
  const listen = (name, renderer) => onSnapshot(collection(db, name), (snapshot) => {
    state[name] = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
    renderer(); renderDashboard();
  }, handleSnapshotError);

  state.unsubscribers.push(listen('doctors', () => {
    state.doctors.sort((a, b) => normalise(a.nameEng).localeCompare(normalise(b.nameEng)));
    populateDoctorSpecialtyFilter();
    renderDoctors();
    renderDoctorArchive();
  }));
  state.unsubscribers.push(listen('appointments', renderAppointments));
  state.unsubscribers.push(listen('users', () => { renderUsers(); renderAppointments(); }));
  state.unsubscribers.push(listen('vaccines', renderVaccines));
  state.unsubscribers.push(listen('packages', renderPackages));
}

function handleSnapshotError(error) {
  console.error(error);
  showToast('Firebase denied an operation. Check Firestore rules.', 'error');
}

function renderDashboard() {
  const activeDoctors = state.doctors.filter((doctor) => doctor.active !== false);
  const archivedDoctors = state.doctors.filter((doctor) => doctor.active === false);

  $('activeDoctorCount').textContent = activeDoctors.length;
  $('doctorArchiveCount').textContent = archivedDoctors.length;
  $('appointmentCount').textContent = state.appointments.length;
  $('patientCount').textContent = state.users.filter((user) => user.role !== 'admin').length;
  $('vaccineCount').textContent = state.vaccines.length;
  $('packageCount').textContent = state.packages.length;
  const recent = [...activeDoctors]
    .sort((a, b) => timestampValue(b.updatedAt ?? b.createdAt) - timestampValue(a.updatedAt ?? a.createdAt))
    .slice(0, 5);
  $('recentDoctors').innerHTML = recent.length ? recent.map((doctor) => `
    <div class="compact-item"><div><strong>${escapeHtml(doctor.nameEng || 'Unnamed doctor')}</strong><span>${escapeHtml(doctor.specialty || 'No specialty')}</span></div><span class="status-pill ${doctor.active === false ? 'inactive' : 'success'}">${doctor.active === false ? 'Inactive' : 'Active'}</span></div>`).join('') : '<div class="empty-state">No doctor records yet.</div>';
}

function populateDoctorSpecialtyFilter() {
  const select = $('doctorSpecialtyFilter');
  if (!select) return;

  const currentValue = select.value || 'all';

  const specialties = [
    ...new Set([
      ...SPECIALTIES,
      ...state.doctors
        .filter((doctor) => doctor.active !== false)
        .map((doctor) => doctor.specialty)
        .filter(Boolean)
    ])
  ].sort((a, b) => normalise(a).localeCompare(normalise(b)));

  select.innerHTML = [
    '<option value="all">All specialties</option>',
    ...specialties.map(
      (specialty) =>
        `<option value="${escapeHtml(specialty)}">${escapeHtml(specialty)}</option>`
    )
  ].join('');

  select.value = specialties.includes(currentValue)
    ? currentValue
    : 'all';
}

function renderDoctors() {
  const search = normalise($('doctorSearch').value);
  const selectedSpecialty = $('doctorSpecialtyFilter')?.value ?? 'all';

  const filtered = state.doctors.filter((doctor) => {
    // Main list contains active doctors only.
    if (doctor.active === false) return false;

    const matchesSearch = !search || [
      doctor.nameEng,
      doctor.nameChinese,
      doctor.location,
      doctor.title
    ].some((value) => normalise(value).includes(search));

    const matchesSpecialty =
      selectedSpecialty === 'all' ||
      normalise(doctor.specialty) === normalise(selectedSpecialty);

    return matchesSearch && matchesSpecialty;
  });

  $('doctorTableBody').innerHTML = filtered.map((doctor) => `
    <tr>
      <td class="doctor-cell">
        <strong>${escapeHtml(doctor.nameEng || 'Unnamed doctor')}</strong>
        <span>${escapeHtml(doctor.nameChinese || doctor.title || '')}</span>
      </td>
      <td>${escapeHtml(doctor.specialty || '—')}</td>
      <td>${escapeHtml(doctor.location || '—')}</td>
      <td>
        <span class="status-pill ${doctor.isBookable === false ? 'warning' : 'success'}">
          ${doctor.isBookable === false ? 'No' : 'Yes'}
        </span>
      </td>
      <td><span class="status-pill success">Active</span></td>
      <td>
        <div class="table-actions">
          <button class="table-button" data-action="edit" data-id="${doctor.id}">Edit</button>
          <button class="table-button danger-text" data-action="archive" data-id="${doctor.id}">Archive</button>
        </div>
      </td>
    </tr>`).join('');

  $('doctorEmptyState').classList.toggle('hidden', filtered.length !== 0);
}

function renderDoctorArchive() {
  const search = normalise($('doctorArchiveSearch').value);

  const archived = state.doctors
    .filter((doctor) => doctor.active === false)
    .filter((doctor) => !search || [
      doctor.nameEng,
      doctor.nameChinese,
      doctor.specialty,
      doctor.location,
      doctor.title
    ].some((value) => normalise(value).includes(search)));

  $('doctorArchiveTableBody').innerHTML = archived.map((doctor) => `
    <tr>
      <td class="doctor-cell">
        <strong>${escapeHtml(doctor.nameEng || 'Unnamed doctor')}</strong>
        <span>${escapeHtml(doctor.nameChinese || doctor.title || '')}</span>
      </td>
      <td>${escapeHtml(doctor.specialty || '—')}</td>
      <td>${escapeHtml(doctor.location || '—')}</td>
      <td>${escapeHtml(safeDate(doctor.archivedAt))}</td>
      <td>
        <div class="table-actions">
          <button class="table-button" data-action="view" data-id="${doctor.id}">View</button>
          <button class="table-button restore-button" data-action="restore" data-id="${doctor.id}">Restore</button>
        </div>
      </td>
    </tr>`).join('');

  $('doctorArchiveEmptyState').classList.toggle('hidden', archived.length !== 0);
  $('doctorArchiveCount').textContent = state.doctors.filter((doctor) => doctor.active === false).length;
}

function openDoctorArchive() {
  $('doctorArchiveSearch').value = '';
  renderDoctorArchive();
  showModal('doctorArchive');
}

function patientForAppointment(appointment) {
  return state.users.find((user) => user.id === appointment.patientUid) ?? null;
}

function appointmentServiceName(appointment) {
  const type = normalise(appointment.type);
  if (type === 'doctor') return appointment.doctorName || appointment.doctorId || '—';
  if (type === 'vaccine') {
    const names = appointment.selectedVaccineNames;
    return Array.isArray(names) ? names.join(', ') : (names || appointment.vaccineName || '—');
  }
  if (type === 'package') return [appointment.packageName, appointment.selectedSubcategory].filter(Boolean).join(' — ') || '—';
  return appointment.doctorName || appointment.packageName || appointment.vaccineName || '—';
}

function statusClass(status) {
  const value = normalise(status);
  if (value === 'cancelled' || value === 'none') return 'inactive';
  if (value === 'pending' || value === 'unpaid') return 'warning';
  return 'success';
}

function renderAppointments() {
  const search = normalise($('appointmentSearch').value);
  const typeFilter = $('appointmentTypeFilter').value;

  const filtered = state.appointments.filter((appointment) => {
    const patient = patientForAppointment(appointment);
    const haystack = [
      patient?.name,
      patient?.mrNo,
      appointment.patientMrNo,
      appointment.patientUid,
      appointment.doctorName,
      appointment.selectedVaccineNames,
      appointment.vaccineName,
      appointment.packageName,
      appointment.selectedSubcategory,
      appointment.status,
      appointment.paymentStatus,
    ];

    return (
      (!search || haystack.some((value) => normalise(value).includes(search))) &&
      (typeFilter === 'all' || normalise(appointment.type) === typeFilter)
    );
  });

  $('appointmentTableBody').innerHTML = filtered.map((appointment) => {
    const patient = patientForAppointment(appointment);
    const type = normalise(appointment.type);

    const serviceName = appointmentServiceName(appointment);

    const typeLabel = type === 'doctor'
      ? 'Doctor'
      : type === 'vaccine'
        ? 'Vaccination'
        : type === 'package'
          ? 'Package'
          : 'Unknown';

    const typeClass = type === 'doctor'
      ? 'type-doctor'
      : type === 'vaccine'
        ? 'type-vaccine'
        : type === 'package'
          ? 'type-package'
          : 'type-unknown';

    return `
      <tr>
        <td class="doctor-cell">
          <strong>${escapeHtml(patient?.name || appointment.patientName || 'Unknown patient')}</strong>
          <span>${escapeHtml(appointment.patientUid || '')}</span>
        </td>
        <td>${escapeHtml(patient?.mrNo || appointment.patientMrNo || '—')}</td>
        <td><span class="appointment-type ${typeClass}">${escapeHtml(typeLabel)}</span></td>
        <td>${escapeHtml(serviceName)}</td>
        <td>${escapeHtml(appointment.appointmentDate || safeDate(appointment.date))}</td>
        <td>${escapeHtml(appointment.timeSlot || '—')}</td>
        <td><span class="status-pill ${statusClass(appointment.status)}">${escapeHtml(appointment.status || 'upcoming')}</span></td>
        <td><span class="status-pill ${statusClass(appointment.paymentStatus)}">${escapeHtml(appointment.paymentStatus || 'unpaid')}</span></td>
        <td>
          <div class="table-actions">
            <button class="table-button" data-action="edit" data-id="${appointment.id}">View / Update</button>
            <button class="table-button danger-text" data-action="cancel" data-id="${appointment.id}" ${normalise(appointment.status) === 'cancelled' ? 'disabled' : ''}>Cancel</button>
          </div>
        </td>
      </tr>`;
  }).join('');

  $('appointmentEmptyState').classList.toggle('hidden', filtered.length !== 0);
}

function renderUsers() {
  const search = normalise($('userSearch').value);
  const status = $('userStatusFilter').value;
  const filtered = state.users.filter((user) => user.role !== 'admin').filter((user) => {
    const active = user.active !== false;
    const matches = !search || [user.name, user.mrNo, user.phone, user.email, user.icNo, user.passport].some((v) => normalise(v).includes(search));
    return matches && (status === 'all' || (status === 'active' && active) || (status === 'inactive' && !active));
  });
  $('userTableBody').innerHTML = filtered.map((user) => `
    <tr><td class="doctor-cell"><strong>${escapeHtml(user.name || 'Unnamed patient')}</strong><span>${escapeHtml(user.icNo || user.passport || '')}</span></td><td>${escapeHtml(user.mrNo || '—')}</td><td>${escapeHtml(user.phone || '—')}</td><td>${escapeHtml(user.email || '—')}</td><td><span class="status-pill ${user.active === false ? 'inactive' : 'success'}">${user.active === false ? 'Inactive' : 'Active'}</span></td><td><div class="table-actions"><button class="table-button" data-action="edit" data-id="${user.id}">Edit</button><button
    class="table-button ${user.active === false ? 'success-text' : 'danger-text'}"
    data-action="toggle"
    data-id="${user.id}">
    ${user.active === false ? 'Activate' : 'Deactivate'}
    </button>
    </div></td></tr>`).join('');
  $('userEmptyState').classList.toggle('hidden', filtered.length !== 0);
}

function renderVaccines() {
  const search = normalise($('vaccineSearch').value);

  const filtered = state.vaccines.filter((item) => {
    return !search || [
      item.name,
      item.title,
      item.description,
      item.details,
      vaccineLocation(item)
    ].some((value) => normalise(value).includes(search));
  });

  $('vaccineTableBody').innerHTML = filtered.map((item) => `
    <tr>
      <td><strong>${escapeHtml(item.name || item.title || 'Unnamed vaccine')}</strong></td>
      <td>${escapeHtml(item.description || item.details || '—')}</td>
      <td>${escapeHtml(vaccineLocation(item))}</td>
      <td>
        <span class="status-pill ${item.active === false ? 'inactive' : 'success'}">
          ${item.active === false ? 'Inactive' : 'Active'}
        </span>
      </td>
      <td>
        <div class="table-actions">
          <button class="table-button" data-action="edit" data-id="${item.id}">Edit</button>
          <button class="table-button danger-text" data-action="delete" data-id="${item.id}">Delete</button>
        </div>
      </td>
    </tr>`).join('');

  $('vaccineEmptyState').classList.toggle('hidden', filtered.length !== 0);
}

function renderPackages() {
  const search = normalise($('packageSearch').value);

  const filtered = state.packages.filter((item) => {
    return !search || [
      item.name,
      item.group,
      packageLocation(item),
      item.description
    ].some((value) => normalise(value).includes(search));
  });

  $('packageTableBody').innerHTML = filtered.map((item) => `
    <tr>
      <td><strong>${escapeHtml(item.name || 'Unnamed package')}</strong></td>
      <td>${escapeHtml(item.group || '—')}</td>
      <td>${escapeHtml(packageLocation(item))}</td>
      <td>
        <span class="status-pill ${item.active === false ? 'inactive' : 'success'}">
          ${item.active === false ? 'Inactive' : 'Active'}
        </span>
      </td>
      <td>
        <div class="table-actions">
          <button class="table-button" data-action="edit" data-id="${item.id}">Edit</button>
          <button class="table-button danger-text" data-action="delete" data-id="${item.id}">Delete</button>
        </div>
      </td>
    </tr>`).join('');

  $('packageEmptyState').classList.toggle('hidden', filtered.length !== 0);
}

function showModal(name) { modals[name].classList.remove('hidden'); }
function hideModal(name) { modals[name].classList.add('hidden'); }

function openDoctorModal(item = null) {
  $('doctorModalTitle').textContent = item ? 'Update doctor' : 'Add doctor';
  $('doctorId').value = item?.id ?? ''; $('nameEng').value = item?.nameEng ?? ''; $('nameChinese').value = item?.nameChinese ?? '';
  $('specialty').value = item?.specialty ?? SPECIALTIES[0]; $('title').value = item?.title ?? ''; $('qualification').value = item?.qualification ?? '';
  $('location').value = item?.location ?? ''; $('contact').value = item?.contact ?? ''; $('imagePath').value = item?.imagePath ?? '';
  $('languages').value = (item?.languages ?? []).join(', '); $('holidayClosures').value = (item?.holidayClosures ?? []).join(', '); $('remarks').value = item?.remarks ?? '';
  $('weeklySchedule').value = JSON.stringify(item?.weeklySchedule ?? DEFAULT_SCHEDULE, null, 2); $('isBookable').checked = item?.isBookable !== false; $('isPrimary').checked = item?.isPrimary === true; $('active').checked = item?.active !== false;
  $('doctorFormError').classList.add('hidden'); showModal('doctor');
}

$('doctorForm').addEventListener('submit', async (event) => {
  event.preventDefault(); const button = $('saveDoctorButton'); const errorBox = $('doctorFormError'); errorBox.classList.add('hidden');
  let weeklySchedule; try { weeklySchedule = JSON.parse($('weeklySchedule').value.trim() || '[]'); if (!Array.isArray(weeklySchedule)) throw new Error(); } catch { errorBox.textContent = 'Weekly schedule must be a valid JSON array.'; errorBox.classList.remove('hidden'); return; }
  const data = { nameEng: $('nameEng').value.trim(), nameChinese: $('nameChinese').value.trim(), specialty: $('specialty').value, title: $('title').value.trim(), qualification: $('qualification').value.trim(), location: $('location').value.trim(), contact: $('contact').value.trim(), imagePath: $('imagePath').value.trim(), languages: csvToArray($('languages').value), holidayClosures: csvToArray($('holidayClosures').value), remarks: $('remarks').value.trim(), weeklySchedule, isBookable: $('isBookable').checked, isPrimary: $('isPrimary').checked, active: $('active').checked, updatedAt: serverTimestamp() };
  setButtonLoading(button, true, 'Saving...');
  try { const id = $('doctorId').value; if (id) await updateDoc(doc(db, 'doctors', id), data); else await addDoc(collection(db, 'doctors'), { ...data, createdAt: serverTimestamp() }); hideModal('doctor'); showToast(id ? 'Doctor updated.' : 'Doctor added.'); } catch (error) { console.error(error); errorBox.textContent = 'Unable to save doctor.'; errorBox.classList.remove('hidden'); } finally { setButtonLoading(button, false); }
});

function openAppointmentModal(item) {
  const patient = patientForAppointment(item);
  $('appointmentId').value = item.id; $('appointmentDate').value = item.appointmentDate || dateInputValue(item.date); $('appointmentTime').value = item.timeSlot || '';
  $('appointmentStatus').value = item.status || 'upcoming'; $('appointmentPaymentStatus').value = item.paymentStatus || 'unpaid';
  $('appointmentSummary').innerHTML = `<strong>${escapeHtml(patient?.name || 'Unknown patient')}</strong><span>${escapeHtml(patient?.mrNo || item.patientMrNo || '—')} · ${escapeHtml(appointmentServiceName(item))}</span>`;
  $('appointmentFormError').classList.add('hidden'); showModal('appointment');
}

function slotIdFor(doctorId, date, timeSlot) {
  const safe = String(timeSlot).replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();
  return `${doctorId}_${date}_${safe}`;
}

async function removeAppointmentSlots(item, batch = null) {
  const refs = [];
  if (item.slotId) refs.push(doc(db, 'appointmentSlots', item.slotId));
  const byAppointment = await getDocs(query(collection(db, 'appointmentSlots'), where('appointmentId', '==', item.id)));
  byAppointment.docs.forEach((snap) => refs.push(snap.ref));
  const unique = [...new Map(refs.map((ref) => [ref.path, ref])).values()];
  if (batch) unique.forEach((ref) => batch.delete(ref));
  else await Promise.all(unique.map((ref) => deleteDoc(ref)));
}

async function updateAppointmentRecord(item, changes) {
  const isDoctor = normalise(item.type) === 'doctor';
  const oldDate = item.appointmentDate || dateInputValue(item.date);
  const oldTime = item.timeSlot || '';
  const changedSchedule = changes.appointmentDate !== oldDate || changes.timeSlot !== oldTime;
  const cancelling = changes.status === 'cancelled';

  if (!isDoctor || (!changedSchedule && !cancelling)) {
    if (cancelling) { changes.paymentStatus = 'none'; await removeAppointmentSlots(item); }
    await updateDoc(doc(db, 'appointments', item.id), { ...changes, date: Timestamp.fromDate(new Date(`${changes.appointmentDate}T00:00:00`)), updatedAt: serverTimestamp(), ...(cancelling ? { cancelledAt: serverTimestamp() } : {}) });
    return;
  }

  const doctorId = item.doctorId;
  if (!doctorId) throw new Error('Doctor ID is missing.');
  const newSlotId = slotIdFor(doctorId, changes.appointmentDate, changes.timeSlot);
  const newSlotRef = doc(db, 'appointmentSlots', newSlotId);
  const appointmentRef = doc(db, 'appointments', item.id);

  await runTransaction(db, async (transaction) => {
    if (!cancelling) {
      const existing = await transaction.get(newSlotRef);
      if (existing.exists() && existing.data().appointmentId !== item.id) throw new Error('The selected slot is already reserved.');
      transaction.set(newSlotRef, { slotId: newSlotId, doctorId, appointmentDate: changes.appointmentDate, timeSlot: changes.timeSlot, appointmentId: item.id, patientUid: item.patientUid, status: 'reserved', updatedAt: serverTimestamp(), createdAt: existing.exists() ? existing.data().createdAt : serverTimestamp() });
    }
    transaction.update(appointmentRef, { ...changes, paymentStatus: cancelling ? 'none' : changes.paymentStatus, slotId: cancelling ? null : newSlotId, date: Timestamp.fromDate(new Date(`${changes.appointmentDate}T00:00:00`)), updatedAt: serverTimestamp(), ...(cancelling ? { cancelledAt: serverTimestamp() } : {}) });
  });
  await removeAppointmentSlots({ ...item, slotId: item.slotId === newSlotId ? null : item.slotId });
}

$('appointmentForm').addEventListener('submit', async (event) => {
  event.preventDefault(); const item = state.appointments.find((x) => x.id === $('appointmentId').value); if (!item) return;
  const button = $('saveAppointmentButton'); const errorBox = $('appointmentFormError'); errorBox.classList.add('hidden'); setButtonLoading(button, true, 'Saving...');
  try { await updateAppointmentRecord(item, { appointmentDate: $('appointmentDate').value, timeSlot: $('appointmentTime').value.trim(), status: $('appointmentStatus').value, paymentStatus: $('appointmentStatus').value === 'cancelled' ? 'none' : $('appointmentPaymentStatus').value }); hideModal('appointment'); showToast('Appointment updated.'); } catch (error) { console.error(error); errorBox.textContent = error.message || 'Unable to update appointment.'; errorBox.classList.remove('hidden'); } finally { setButtonLoading(button, false); }
});

function openUserModal(item) {
  $('userId').value = item.id; $('userName').value = item.name || ''; $('userMrNo').value = item.mrNo || ''; $('userPhone').value = item.phone || ''; $('userEmail').value = item.email || ''; $('userIcNo').value = item.icNo || ''; $('userPassport').value = item.passport || ''; $('userActive').checked = item.active !== false; $('userFormError').classList.add('hidden'); showModal('user');
}

$('userForm').addEventListener('submit', async (event) => {
  event.preventDefault(); const button = $('saveUserButton'); const errorBox = $('userFormError'); errorBox.classList.add('hidden'); setButtonLoading(button, true, 'Saving...');
  try { await updateDoc(doc(db, 'users', $('userId').value), { name: $('userName').value.trim(), mrNo: $('userMrNo').value.trim(), phone: $('userPhone').value.trim(), email: $('userEmail').value.trim(), icNo: $('userIcNo').value.trim(), passport: $('userPassport').value.trim(), active: $('userActive').checked, updatedAt: serverTimestamp() }); hideModal('user'); showToast('Patient updated.'); } catch (error) { console.error(error); errorBox.textContent = 'Unable to update patient.'; errorBox.classList.remove('hidden'); } finally { setButtonLoading(button, false); }
});

function openVaccineModal(item = null) {
  $('vaccineModalTitle').textContent = item ? 'Update vaccine' : 'Add vaccine'; $('vaccineId').value = item?.id ?? ''; $('vaccineName').value = item?.name ?? item?.title ?? ''; $('vaccineLocation').value = vaccineLocation(item ?? {}); $('vaccineContact').value = item?.contact ?? ''; $('vaccinePrice').value = firstPresent(item, ['price', 'fee', 'amount', 'vaccinePrice', 'cost', 'deposit']) ?? ''; $('vaccineDeposit').value = item?.deposit ?? ''; $('vaccineAvailability').value = item?.availability ?? ''; $('vaccineImagePath').value = item?.imagePath ?? ''; $('vaccineDescription').value = item?.description ?? ''; $('vaccineRemarks').value = item?.remarks ?? ''; $('vaccineActive').checked = item?.active !== false; $('vaccineFormError').classList.add('hidden'); showModal('vaccine');
}

$('vaccineForm').addEventListener('submit', async (event) => {
  event.preventDefault(); const button = $('saveVaccineButton'); const errorBox = $('vaccineFormError'); errorBox.classList.add('hidden'); setButtonLoading(button, true, 'Saving...');
  const data = { name: $('vaccineName').value.trim(), location: $('vaccineLocation').value.trim(), contact: $('vaccineContact').value.trim(), price: numberValue($('vaccinePrice').value), deposit: numberValue($('vaccineDeposit').value), availability: $('vaccineAvailability').value.trim(), imagePath: $('vaccineImagePath').value.trim(), description: $('vaccineDescription').value.trim(), remarks: $('vaccineRemarks').value.trim(), active: $('vaccineActive').checked, updatedAt: serverTimestamp() };
  try { const id = $('vaccineId').value; if (id) await updateDoc(doc(db, 'vaccines', id), data); else await addDoc(collection(db, 'vaccines'), { ...data, createdAt: serverTimestamp() }); hideModal('vaccine'); showToast(id ? 'Vaccine updated.' : 'Vaccine added.'); } catch (error) { console.error(error); errorBox.textContent = 'Unable to save vaccine.'; errorBox.classList.remove('hidden'); } finally { setButtonLoading(button, false); }
});

function openPackageModal(item = null) {
  $('packageModalTitle').textContent = item ? 'Update package' : 'Add package'; $('packageId').value = item?.id ?? ''; $('packageName').value = item?.name ?? ''; $('packageGroup').value = item?.group ?? 'our'; $('packageLocation').value = packageLocation(item ?? {}); $('packageContact').value = item?.contact ?? ''; $('packagePrice').value = firstPresent(item, ['price', 'fee', 'amount', 'packagePrice', 'cost']) ?? ''; $('packageImagePath').value = item?.imagePath ?? ''; $('packageDescription').value = item?.description ?? ''; $('packageSubcategories').value = Array.isArray(item?.subcategories) ? item.subcategories.join(', ') : (item?.subcategories ?? ''); $('packageActive').checked = item?.active !== false; $('packageFormError').classList.add('hidden'); showModal('package');
}

$('packageForm').addEventListener('submit', async (event) => {
  event.preventDefault(); const button = $('savePackageButton'); const errorBox = $('packageFormError'); errorBox.classList.add('hidden'); setButtonLoading(button, true, 'Saving...');
  const data = { name: $('packageName').value.trim(), group: $('packageGroup').value, location: $('packageLocation').value.trim(), contact: $('packageContact').value.trim(), price: numberValue($('packagePrice').value), imagePath: $('packageImagePath').value.trim(), description: $('packageDescription').value.trim(), subcategories: csvToArray($('packageSubcategories').value), active: $('packageActive').checked, updatedAt: serverTimestamp() };
  try { const id = $('packageId').value; if (id) await updateDoc(doc(db, 'packages', id), data); else await addDoc(collection(db, 'packages'), { ...data, createdAt: serverTimestamp() }); hideModal('package'); showToast(id ? 'Package updated.' : 'Package added.'); } catch (error) { console.error(error); errorBox.textContent = 'Unable to save package.'; errorBox.classList.remove('hidden'); } finally { setButtonLoading(button, false); }
});

function openConfirmation(title, message, handler) { $('confirmTitle').textContent = title; $('confirmMessage').textContent = message; state.confirmHandler = handler; showModal('confirm'); }
function closeConfirmation() { hideModal('confirm'); state.confirmHandler = null; }
$('confirmCancelButton').addEventListener('click', closeConfirmation);
$('confirmActionButton').addEventListener('click', async () => { const button = $('confirmActionButton'); if (!state.confirmHandler) return; setButtonLoading(button, true, 'Working...'); try { await state.confirmHandler(); closeConfirmation(); } catch (error) { console.error(error); showToast(error.message || 'The action failed.', 'error'); } finally { setButtonLoading(button, false); } });

function wireTableActions(bodyId, collectionName, stateKey, editHandler) {
  $(bodyId).addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]'); if (!button) return;
    const item = state[stateKey].find((x) => x.id === button.dataset.id); if (!item) return;
    if (button.dataset.action === 'edit') editHandler(item);
    if (button.dataset.action === 'toggle') openConfirmation(item.active === false ? 'Activate record' : 'Archive record', 'This changes visibility without deleting historical data.', async () => { await updateDoc(doc(db, collectionName, item.id), { active: item.active === false, updatedAt: serverTimestamp() }); showToast(item.active === false ? 'Record activated.' : 'Record archived.'); });
    if (button.dataset.action === 'delete') openConfirmation('Permanently delete record', 'This cannot be undone. Archive is safer when historical records exist.', async () => { await deleteDoc(doc(db, collectionName, item.id)); showToast('Record deleted.'); });
  });
}

$('doctorTableBody').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;

  const doctor = state.doctors.find((item) => item.id === button.dataset.id);
  if (!doctor) return;

  if (button.dataset.action === 'edit') {
    openDoctorModal(doctor);
  }

  if (button.dataset.action === 'archive') {
    openConfirmation(
      'Archive doctor',
      `${doctor.nameEng || 'This doctor'} will be removed from the active doctor list and patient booking app. The record can be restored from the Archive Bin.`,
      async () => {
        await updateDoc(doc(db, 'doctors', doctor.id), {
          active: false,
          isBookable: false,
          archivedAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        showToast('Doctor moved to the Archive Bin.');
      }
    );
  }
});

$('doctorArchiveTableBody').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;

  const doctor = state.doctors.find((item) => item.id === button.dataset.id);
  if (!doctor) return;

  if (button.dataset.action === 'view') {
    hideModal('doctorArchive');
    openDoctorModal(doctor);
  }

  if (button.dataset.action === 'restore') {
    openConfirmation(
      'Restore doctor',
      `${doctor.nameEng || 'This doctor'} will return to the active doctor list. You can edit the doctor afterward to change booking availability.`,
      async () => {
        await updateDoc(doc(db, 'doctors', doctor.id), {
          active: true,
          isBookable: true,
          archivedAt: null,
          restoredAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        showToast('Doctor restored successfully.');
      }
    );
  }
});

wireTableActions('vaccineTableBody', 'vaccines', 'vaccines', openVaccineModal);
wireTableActions('packageTableBody', 'packages', 'packages', openPackageModal);

$('appointmentTableBody').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]'); if (!button) return;
  const item = state.appointments.find((x) => x.id === button.dataset.id); if (!item) return;
  if (button.dataset.action === 'edit') openAppointmentModal(item);
  if (button.dataset.action === 'cancel') openConfirmation('Cancel appointment', 'The appointment will be preserved, payment becomes none, and a doctor slot will be released.', async () => { await updateAppointmentRecord(item, { appointmentDate: item.appointmentDate || dateInputValue(item.date), timeSlot: item.timeSlot || '', status: 'cancelled', paymentStatus: 'none' }); showToast('Appointment cancelled.'); });
});

$('userTableBody').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]'); if (!button) return;
  const item = state.users.find((x) => x.id === button.dataset.id); if (!item) return;
  if (button.dataset.action === 'edit') openUserModal(item);
  if (button.dataset.action === 'toggle') openConfirmation(item.active === false ? 'Activate patient' : 'Deactivate patient', 'The profile remains stored for audit and appointment history.', async () => { await updateDoc(doc(db, 'users', item.id), { active: item.active === false, updatedAt: serverTimestamp() }); showToast(item.active === false ? 'Patient activated.' : 'Patient deactivated.'); });
});

const closeMap = [
  ['closeDoctorModalButton', 'doctor'], ['cancelDoctorButton', 'doctor'], ['closeAppointmentModalButton', 'appointment'], ['cancelAppointmentButton', 'appointment'],
  ['closeUserModalButton', 'user'], ['cancelUserButton', 'user'], ['closeVaccineModalButton', 'vaccine'], ['cancelVaccineButton', 'vaccine'],
  ['closePackageModalButton', 'package'], ['cancelPackageButton', 'package']
];
closeMap.forEach(([id, name]) => $(id).addEventListener('click', () => hideModal(name)));
Object.entries(modals).forEach(([name, modal]) => { if (name !== 'confirm') modal.addEventListener('click', (event) => { if (event.target === modal) hideModal(name); }); });

$('doctorSearch').addEventListener('input', renderDoctors);
$('doctorSpecialtyFilter').addEventListener('change', renderDoctors);
$('doctorArchiveSearch').addEventListener('input', renderDoctorArchive);
$('doctorArchiveButton').addEventListener('click', openDoctorArchive);
$('closeDoctorArchiveButton').addEventListener('click', () => hideModal('doctorArchive'));
['appointmentSearch', 'appointmentTypeFilter'].forEach((id) => $(id).addEventListener(id.includes('Search') ? 'input' : 'change', renderAppointments));
['userSearch', 'userStatusFilter'].forEach((id) => $(id).addEventListener(id.includes('Search') ? 'input' : 'change', renderUsers));
$('vaccineSearch').addEventListener('input', renderVaccines);
$('packageSearch').addEventListener('input', renderPackages);

SPECIALTIES.forEach((name) => { const option = document.createElement('option'); option.value = name; option.textContent = name; $('specialty').appendChild(option); });

const sectionNames = { dashboardSection: 'Dashboard', doctorsSection: 'Doctors', appointmentsSection: 'Appointments', usersSection: 'Patients', vaccinesSection: 'Vaccines', packagesSection: 'Packages' };
const primaryActions = { dashboardSection: ['+ Add doctor', () => openDoctorModal()], doctorsSection: ['+ Add doctor', () => openDoctorModal()], vaccinesSection: ['+ Add vaccine', () => openVaccineModal()], packagesSection: ['+ Add package', () => openPackageModal()] };

function updatePrimaryAction(view) {
  const button = $('primaryActionButton');
  const archiveButton = $('doctorArchiveButton');
  const action = primaryActions[view];

  button.classList.toggle('hidden', !action);
  archiveButton.classList.toggle('hidden', view !== 'doctorsSection');

  if (action) {
    button.textContent = action[0];
    button.onclick = action[1];
  }
}

updatePrimaryAction('dashboardSection');
document.querySelectorAll('.nav-item').forEach((button) => button.addEventListener('click', () => {
  state.currentView = button.dataset.view;
  document.querySelectorAll('.nav-item').forEach((item) => item.classList.remove('active')); button.classList.add('active');
  document.querySelectorAll('.content-section').forEach((section) => section.classList.add('hidden')); $(button.dataset.view).classList.remove('hidden');
  $('pageTitle').textContent = sectionNames[button.dataset.view]; updatePrimaryAction(button.dataset.view);
}));
