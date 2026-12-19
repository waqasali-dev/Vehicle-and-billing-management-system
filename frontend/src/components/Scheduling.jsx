import React, { useState, useEffect, useRef } from 'react';
import Sidebar from './Sidebar';
import StyledLoading from './StyledLoading';
import CloseIcon from '@mui/icons-material/Close';
import AddIcon from '@mui/icons-material/Add';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import AccessTimeIcon from '@mui/icons-material/AccessTime';
import PersonIcon from '@mui/icons-material/Person';
import DirectionsCarIcon from '@mui/icons-material/DirectionsCar';
import RefreshIcon from '@mui/icons-material/Refresh';
import DeleteIcon from '@mui/icons-material/Delete';
import EditIcon from '@mui/icons-material/Edit';
import SettingsIcon from '@mui/icons-material/Settings';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import './css/Scheduling.css';
import './css/ScheduleViews.css';
import VehicleVisual from './VehicleVisual';
import { API_BASE_URL } from '../config/api';
import { useCurrency } from '../context/CurrencyContext';
import ScheduleViews from './scheduling/ScheduleViews';
import ScheduleLayoutPanel from './scheduling/ScheduleLayoutPanel';
import useScheduleLayout from './scheduling/useScheduleLayout';
import { VIEWS, colorScheme, dayOf, describeTask, periodTitle, stepDate, toDateStr } from './scheduling/scheduleLayout';

const DEFAULT_BAYS = [
    { id: 'B1', bay_id: 'B1', name: 'B1', bay_name: 'Bay 1 - Heavy Repair', bay_type: 'heavy_repair', opening_time: '08:00', closing_time: '18:00', slot_duration_minutes: 60, loadPercent: '60%', loadType: 'pending' },
    { id: 'B2', bay_id: 'B2', name: 'B2', bay_name: 'Bay 2 - Diagnostics & Elect.', bay_type: 'diagnostics', opening_time: '08:00', closing_time: '18:00', slot_duration_minutes: 60, loadPercent: '40%', loadType: 'success' },
    { id: 'B3', bay_id: 'B3', name: 'B3', bay_name: 'Bay 3 - Express Lube & Tires', bay_type: 'express', opening_time: '08:00', closing_time: '18:00', slot_duration_minutes: 30, loadPercent: '20%', loadType: 'success' },
];

const PRIORITY_OPTIONS = [
    { value: 'low', label: 'Low Priority', colorClass: 'badge-success' },
    { value: 'standard', label: 'Standard', colorClass: 'badge-pending' },
    { value: 'high', label: 'High Priority', colorClass: 'badge-error' },
    { value: 'urgent', label: 'Urgent Priority', colorClass: 'badge-urgent' },
];

export default function Scheduling() {
    const { openSettingsModal, workingHours } = useCurrency();
    const { layout, change: changeLayout, saveState, retry: retrySave } = useScheduleLayout();
    const [isLayoutOpen, setIsLayoutOpen] = useState(false);
    const [isSidebarOpen, setIsSidebarOpen] = useState(false);
    const todayStr = toDateStr(new Date());
    const [selectedDate, setSelectedDate] = useState(todayStr);

    const [sidebarTab, setSidebarTab] = useState('selected_day'); // 'selected_day' | 'unscheduled'
    const [bays, setBays] = useState(DEFAULT_BAYS);
    const [scheduledTasks, setScheduledTasks] = useState([]);
    const [unscheduledWorkOrders, setUnscheduledWorkOrders] = useState([]);
    const [staffList, setStaffList] = useState([]);
    const [workOrdersList, setWorkOrdersList] = useState([]);
    const [isLoading, setIsLoading] = useState(true);
    const [notification, setNotification] = useState(null);
    const [selectedBayDetails, setSelectedBayDetails] = useState(null);

    // ==========================================
    // APPOINT CAR TO BAY MODAL STATE
    // ==========================================
    const [isAppointModalOpen, setIsAppointModalOpen] = useState(false);
    const [eligibleWorkOrders, setEligibleWorkOrders] = useState([]);
    const [appointForm, setAppointForm] = useState({
        work_order_id: '',
        bay_id: 'B1',
        appointment_date: todayStr,
        start_time: '',
        end_time: '',
        assigned_staff_id: '',
        service_type: 'Diagnostics & Intake Service',
        customer_notes: '',
    });
    const [availableSlots, setAvailableSlots] = useState([]);
    const [isSlotsLoading, setIsSlotsLoading] = useState(false);
    const [isAppointing, setIsAppointing] = useState(false);

    // ==========================================
    // BAY CONFIGURATION MODAL STATE
    // ==========================================
    const [isBayConfigOpen, setIsBayConfigOpen] = useState(false);
    const [newBayForm, setNewBayForm] = useState({
        bay_id: '',
        bay_name: '',
        bay_type: 'general',
        opening_time: '08:00',
        closing_time: '18:00',
        slot_duration_minutes: 60,
    });
    const [isCreatingBay, setIsCreatingBay] = useState(false);

    // ==========================================
    // QUICK TASK MODAL STATE
    // ==========================================
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [taskForm, setTaskForm] = useState({
        task_title: '',
        task_description: '',
        priority: 'standard',
        bay_assigned: 'B1',
        scheduled_date: todayStr,
        start_time: '09:00',
        end_time: '11:00',
        duration_hours: '2.0',
        assigned_staff_id: '',
        vehicle_id: '',
        work_order_id: '',
    });
    const [isSubmitting, setIsSubmitting] = useState(false);

    // ==========================================
    // EDIT TASK / SCHEDULE MODAL STATE
    // ==========================================
    const [isEditTaskModalOpen, setIsEditTaskModalOpen] = useState(false);
    const [editTaskForm, setEditTaskForm] = useState({
        task_id: '',
        work_order_id: '',
        bay_assigned: 'B1',
        scheduled_date: todayStr,
        start_time: '09:00',
        end_time: '11:00',
        assigned_staff_id: '',
        task_title: '',
        priority: 'standard',
        task_description: '',
    });
    const [editSlots, setEditSlots] = useState([]);
    const [isEditSlotsLoading, setIsEditSlotsLoading] = useState(false);
    const [isSavingEditTask, setIsSavingEditTask] = useState(false);

    const notificationTimerRef = useRef(null);

    useEffect(() => {
        return () => {
            if (notificationTimerRef.current) clearTimeout(notificationTimerRef.current);
        };
    }, []);

    const showNotification = (msg, type = 'success') => {
        if (notificationTimerRef.current) clearTimeout(notificationTimerRef.current);
        setNotification({ msg, type });
        notificationTimerRef.current = setTimeout(() => setNotification(null), 4500);
    };

    // Fetch Bays from API
    const fetchBays = async () => {
        try {
            const res = await fetch(`${API_BASE_URL}/bays`);
            if (res.ok) {
                const json = await res.json();
                if (json.success && Array.isArray(json.data) && json.data.length > 0) {
                    setBays(
                        json.data.map((b) => ({
                            ...b,
                            id: b.bay_id,
                            name: b.bay_id,
                            label: b.bay_name,
                        }))
                    );
                }
            }
        } catch (err) {
            console.warn('Using default bays fallback:', err.message);
        }
    };

    // Fetch Eligible Work Orders strictly in 'received' or 'diagnosed' phase
    const fetchEligibleWorkOrders = async () => {
        try {
            const res = await fetch(`${API_BASE_URL}/appointments/eligible-work-orders`);
            if (res.ok) {
                const json = await res.json();
                if (json.success && Array.isArray(json.data)) {
                    setEligibleWorkOrders(json.data);
                }
            }
        } catch (err) {
            console.error('Error fetching eligible work orders:', err);
        }
    };

    // Fetch Real-Time Slots for Appoint Modal
    const fetchSlotsForAppoint = async (bayId, date) => {
        if (!bayId || !date) return;
        setIsSlotsLoading(true);
        try {
            const res = await fetch(`${API_BASE_URL}/bays/${encodeURIComponent(bayId)}/available-slots?date=${date}`);
            if (res.ok) {
                const json = await res.json();
                if (json.success && Array.isArray(json.slots)) {
                    setAvailableSlots(json.slots);
                }
            }
        } catch (err) {
            console.error('Error fetching slots:', err);
        } finally {
            setIsSlotsLoading(false);
        }
    };

    // Fetch Tasks, Staff, and Work Orders
    const fetchSchedules = async () => {
        setIsLoading(true);
        try {
            const [schedRes, staffRes, woRes] = await Promise.all([
                fetch(`${API_BASE_URL}/schedules`),
                fetch(`${API_BASE_URL}/staff/list`),
                fetch(`${API_BASE_URL}/work-orders`),
            ]);

            if (schedRes.ok) {
                const schedJson = await schedRes.json();
                if (schedJson.success && Array.isArray(schedJson.data)) {
                    setScheduledTasks(
                        schedJson.data.filter((t) => t.status !== 'cancelled')
                    );
                }
            }

            if (staffRes.ok) {
                const staffJson = await staffRes.json();
                if (staffJson.success) setStaffList(staffJson.data || []);
            }

            if (woRes.ok) {
                const woJson = await woRes.json();
                if (woJson.success && Array.isArray(woJson.data)) {
                    setWorkOrdersList(woJson.data);
                    const unscheduled = woJson.data.filter(
                        (wo) =>
                            !wo.scheduled_start &&
                            ['received', 'diagnosed', 'scheduled'].includes(wo.status)
                    );
                    setUnscheduledWorkOrders(unscheduled);
                }
            }
        } catch (err) {
            console.error('Error fetching schedules:', err);
            showNotification(`Notice: ${err.message}`, 'error');
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        fetchBays();
        fetchSchedules();
        fetchEligibleWorkOrders();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Update form date when selectedDate changes
    useEffect(() => {
        setTaskForm((prev) => ({ ...prev, scheduled_date: selectedDate }));
        setAppointForm((prev) => ({ ...prev, appointment_date: selectedDate }));
    }, [selectedDate]);

    // When Appoint Modal opens or bay/date changes, refresh slots
    useEffect(() => {
        if (isAppointModalOpen && appointForm.bay_id && appointForm.appointment_date) {
            fetchSlotsForAppoint(appointForm.bay_id, appointForm.appointment_date);
        }
    }, [isAppointModalOpen, appointForm.bay_id, appointForm.appointment_date]);

    const openDay = (date) => {
        setSelectedDate(date);
        changeLayout({ view: 'day' });
    };

    const openBooking = (preset = {}) => {
        if (preset.appointment_date) setSelectedDate(preset.appointment_date);
        setAppointForm((prev) => ({ ...prev, ...preset, start_time: '', end_time: '' }));
        fetchEligibleWorkOrders();
        setIsAppointModalOpen(true);
    };

    // Handle Quick Task Form Change
    const handleFormChange = (e) => {
        const { name, value } = e.target;
        setTaskForm((prev) => {
            const updated = { ...prev, [name]: value };
            if (name === 'work_order_id' && value) {
                const matchedWO = workOrdersList.find((w) => w.work_order_id === value);
                if (matchedWO) {
                    updated.vehicle_id = matchedWO.vehicle_id || '';
                    if (!updated.task_title) {
                        updated.task_title = `WO ${matchedWO.work_order_id} - ${matchedWO.make} ${matchedWO.model}`;
                    }
                }
            }
            return updated;
        });
    };

    // Submit Quick Task
    const handleCreateTask = async (e) => {
        e.preventDefault();
        if (isSubmitting) return;

        if (!taskForm.task_title.trim() || !taskForm.scheduled_date) {
            showNotification('Task Title and Date are required.', 'error');
            return;
        }
        if (taskForm.start_time && taskForm.end_time && taskForm.start_time >= taskForm.end_time) {
            showNotification('Task End Time must be after Start Time.', 'error');
            return;
        }

        setIsSubmitting(true);
        try {
            const res = await fetch(`${API_BASE_URL}/schedules`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(taskForm),
            });
            const json = await res.json();

            if (!res.ok) {
                showNotification(json.error || 'Failed to create task', 'error');
                return;
            }

            showNotification('Scheduled task added successfully!', 'success');
            setIsModalOpen(false);
            setTaskForm({
                task_title: '',
                task_description: '',
                priority: 'standard',
                bay_assigned: bays[0]?.bay_id || 'B1',
                scheduled_date: selectedDate,
                start_time: '09:00',
                end_time: '11:00',
                duration_hours: '2.0',
                assigned_staff_id: '',
                vehicle_id: '',
                work_order_id: '',
            });
            fetchSchedules();
        } catch (err) {
            showNotification(`Error: ${err.message}`, 'error');
        } finally {
            setIsSubmitting(false);
        }
    };

    // Submit Admin Appoint Car to Bay
    const handleAdminAppoint = async (e) => {
        e.preventDefault();
        if (isAppointing) return;

        if (!appointForm.work_order_id) {
            showNotification('Please select a car / work order in received or diagnosed phase.', 'error');
            return;
        }
        if (!appointForm.start_time || !appointForm.end_time) {
            showNotification('Please select an available time slot for the bay.', 'error');
            return;
        }

        setIsAppointing(true);
        try {
            const res = await fetch(`${API_BASE_URL}/appointments/admin-appoint`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(appointForm),
            });
            const json = await res.json();

            if (!res.ok) {
                showNotification(json.error || 'Failed to appoint car to bay', 'error');
                return;
            }

            showNotification(json.message || 'Vehicle appointed to bay successfully!', 'success');
            setIsAppointModalOpen(false);
            setAppointForm({
                work_order_id: '',
                bay_id: bays[0]?.bay_id || 'B1',
                appointment_date: selectedDate,
                start_time: '',
                end_time: '',
                assigned_staff_id: '',
                service_type: 'Diagnostics & Intake Service',
                customer_notes: '',
            });
            await Promise.all([
                fetchSchedules(),
                fetchEligibleWorkOrders(),
                fetchBays(),
            ]);
        } catch (err) {
            showNotification(`Error: ${err.message}`, 'error');
        } finally {
            setIsAppointing(false);
        }
    };

    // Create New Workshop Bay (Admin)
    const handleCreateBay = async (e) => {
        e.preventDefault();
        if (isCreatingBay) return;
        if (!newBayForm.bay_name.trim()) {
            showNotification('Bay Name is required.', 'error');
            return;
        }

        setIsCreatingBay(true);
        try {
            const res = await fetch(`${API_BASE_URL}/bays`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(newBayForm),
            });
            const json = await res.json();

            if (!res.ok) {
                showNotification(json.error || 'Failed to create workshop bay', 'error');
                return;
            }

            showNotification(`Workshop Bay '${json.data.bay_name}' configured!`, 'success');
            setNewBayForm({
                bay_id: '',
                bay_name: '',
                bay_type: 'general',
                opening_time: '08:00',
                closing_time: '18:00',
                slot_duration_minutes: 60,
            });
            fetchBays();
        } catch (err) {
            showNotification(`Error: ${err.message}`, 'error');
        } finally {
            setIsCreatingBay(false);
        }
    };

    // Toggle Bay Active State
    const handleToggleBayStatus = async (bay) => {
        try {
            const res = await fetch(`${API_BASE_URL}/bays/${bay.bay_id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ is_active: !bay.is_active }),
            });
            const json = await res.json().catch(() => ({}));
            if (res.ok) {
                showNotification(`Bay '${bay.bay_name}' status updated`, 'success');
                await fetchBays();
            } else {
                showNotification(json.error || 'Failed to update bay status', 'error');
            }
        } catch (err) {
            showNotification(`Error: ${err.message}`, 'error');
        }
    };

    // Open Bay Schedule Details View
    const handleOpenBayDetails = (row, day, tasks) => {
        setSelectedBayDetails({
            bayId: row.code,
            bayName: row.name || row.code,
            date: day.fullDate,
            dateLabel: `${day.name}, ${day.monthName} ${day.dateNumber}`,
            tasks,
        });
    };

    // Delete Task
    const handleDeleteTask = async (taskId, e, skipConfirm = false) => {
        if (e) e.stopPropagation();
        if (!skipConfirm && !window.confirm('Are you sure you want to remove this scheduled task?')) return;

        try {
            const res = await fetch(`${API_BASE_URL}/schedules/${taskId}`, {
                method: 'DELETE',
            });
            const json = await res.json().catch(() => ({}));
            if (res.ok) {
                showNotification('Task deleted from schedule', 'info');
                setSelectedBayDetails((prev) => {
                    if (!prev) return null;
                    return {
                        ...prev,
                        tasks: prev.tasks.filter((t) => (t.task_id || t.id) !== taskId),
                    };
                });
                await Promise.all([fetchSchedules(), fetchEligibleWorkOrders(), fetchBays()]);
            } else {
                showNotification(json.error || 'Failed to delete scheduled task', 'error');
            }
        } catch (err) {
            showNotification(`Error: ${err.message}`, 'error');
        }
    };

    // Edit Task / Reschedule Handlers
    const fetchSlotsForEditTask = async (bayId, date) => {
        if (!bayId || !date) return;
        setIsEditSlotsLoading(true);
        try {
            const res = await fetch(`${API_BASE_URL}/bays/${encodeURIComponent(bayId)}/available-slots?date=${date}`);
            if (res.ok) {
                const json = await res.json();
                if (json.success && Array.isArray(json.slots)) {
                    setEditSlots(json.slots);
                }
            }
        } catch (err) {
            console.error('Error fetching edit slots:', err);
        } finally {
            setIsEditSlotsLoading(false);
        }
    };

    const handleOpenEditTask = (task, e) => {
        if (e) e.stopPropagation();
        const initialBay = task.bay_assigned || bays[0]?.bay_id || 'B1';
        const initialDate = task.scheduled_date || selectedDate;
        setEditTaskForm({
            task_id: task.task_id,
            work_order_id: task.work_order_id || '',
            bay_assigned: initialBay,
            scheduled_date: initialDate,
            start_time: task.start_time || '09:00',
            end_time: task.end_time || '10:00',
            assigned_staff_id: task.assigned_staff_id || '',
            task_title: task.task_title || '',
            priority: task.priority || 'standard',
            task_description: task.task_description || '',
        });
        setIsEditTaskModalOpen(true);
        fetchSlotsForEditTask(initialBay, initialDate);
    };

    const handleSaveEditTask = async (e) => {
        e.preventDefault();
        if (isSavingEditTask) return;
        if (!editTaskForm.bay_assigned || !editTaskForm.scheduled_date || !editTaskForm.start_time || !editTaskForm.end_time) {
            showNotification('Bay, date, and time slot are required.', 'error');
            return;
        }
        if (editTaskForm.start_time >= editTaskForm.end_time) {
            showNotification('End time must be after start time.', 'error');
            return;
        }

        setIsSavingEditTask(true);
        try {
            const res = await fetch(`${API_BASE_URL}/schedules/${editTaskForm.task_id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(editTaskForm),
            });
            const json = await res.json();
            if (!res.ok) {
                showNotification(json.error || 'Failed to update scheduled task', 'error');
                return;
            }

            showNotification('Scheduled task updated successfully!', 'success');
            setIsEditTaskModalOpen(false);
            await Promise.all([fetchSchedules(), fetchEligibleWorkOrders(), fetchBays()]);
        } catch (err) {
            showNotification(`Error: ${err.message}`, 'error');
        } finally {
            setIsSavingEditTask(false);
        }
    };

    const visibleTasks = layout.show_finished ? scheduledTasks : scheduledTasks.filter((t) => t.status !== 'completed');
    const tasksForSelectedDay = visibleTasks.filter((t) => t.scheduled_date === selectedDate);
    const selectedDayObj = dayOf(selectedDate);
    const selectedDayTitle = `${selectedDayObj.name}, ${selectedDayObj.monthName} ${selectedDayObj.dateNumber}`;
    const { toneOf, legend: fullLegend } = colorScheme(layout.color_by, visibleTasks);
    const legend = fullLegend.filter((item) => item.label !== 'Finished' || layout.show_finished);
    const todayLabel = { day: 'Today', month: 'This month' }[layout.view] || 'This week';
    // Refreshing keeps the schedule on screen; the loader is only for the first visit
    const isFirstLoad = isLoading && scheduledTasks.length === 0;

    // Find currently selected WO details for Appoint Modal
    const selectedWoObj = eligibleWorkOrders.find((w) => w.work_order_id === appointForm.work_order_id);

    return (
        <div className="scheduling-layout">
            <Sidebar isOpen={isSidebarOpen} onClose={() => setIsSidebarOpen(false)} />

            <div className="scheduling-wrapper">
                {/* Header Bar */}
                <header className="scheduling-header">
                    <div className="header-left">
                        <button
                            className="mobile-menu-btn"
                            onClick={() => setIsSidebarOpen(true)}
                            aria-label="Open Navigation Menu"
                        >
                            <span className="material-symbols-outlined">menu</span>
                        </button>
                        <h2 className="header-title">Scheduling</h2>
                    </div>

                    <div className="header-actions">
                        {/* Manage Bays Button */}
                        <button
                            type="button"
                            className="btn-manage-bays"
                            onClick={() => setIsBayConfigOpen(true)}
                            title="Configure Workshop Bays, Timings & Capacity"
                        >
                            <SettingsIcon fontSize="small" />
                            <span>Bays ({bays.length})</span>
                        </button>

                        {/* Appoint Car to Bay Button */}
                        <button
                            type="button"
                            className="btn-appoint-cta"
                            onClick={() => {
                                fetchEligibleWorkOrders();
                                setIsAppointModalOpen(true);
                            }}
                            title="Appoint a received or diagnosed vehicle to a bay slot"
                        >
                            <span className="material-symbols-outlined">car_repair</span>
                            <span>Book a bay</span>
                        </button>

                        <button className="icon-btn" onClick={() => { fetchSchedules(); fetchBays(); fetchEligibleWorkOrders(); }} disabled={isLoading} title="Refresh Schedules">
                            <RefreshIcon className={isLoading ? 'spinning-icon' : ''} fontSize="small" />
                        </button>
                    </div>
                </header>

                {/* Toast Notification Banner */}
                {notification && (
                    <div className={`page-toast toast-${notification.type}`} role="status">
                        <span>{notification.msg}</span>
                    </div>
                )}

                {/* Main Interactive Workspace Area */}
                <main className={`scheduling-main ${layout.show_side_panel || isLayoutOpen ? '' : 'no-rail'}`}>
                    {/* Left Schedule / Tasks Panel */}
                    {layout.show_side_panel && <aside className="unscheduled-sidebar">
                        <div className="unscheduled-card">
                            {/* Side Panel Tabs: Selected Day vs Unscheduled */}
                            <div className="side-panel-tabs">
                                <button
                                    type="button"
                                    className={`side-tab-btn ${sidebarTab === 'selected_day' ? 'active' : ''}`}
                                    onClick={() => setSidebarTab('selected_day')}
                                >
                                    <CalendarMonthIcon fontSize="inherit" />
                                    <span>{selectedDayObj.name} bookings</span>
                                </button>
                                <button
                                    type="button"
                                    className={`side-tab-btn ${sidebarTab === 'unscheduled' ? 'active' : ''}`}
                                    onClick={() => setSidebarTab('unscheduled')}
                                >
                                    <span>Backlog ({unscheduledWorkOrders.length})</span>
                                </button>
                            </div>

                            {/* Panel Header */}
                            <div className="unscheduled-header">
                                <div className="title-group">
                                    <span className="material-symbols-outlined text-warning">
                                        {sidebarTab === 'selected_day' ? 'event_available' : 'pending_actions'}
                                    </span>
                                    <h3 style={{ fontSize: '14px' }}>
                                        {sidebarTab === 'selected_day' ? selectedDayTitle : 'Unscheduled Work Orders'}
                                    </h3>
                                </div>
                                <span className="count-pill">
                                    {sidebarTab === 'selected_day'
                                        ? `${tasksForSelectedDay.length} booked`
                                        : `${unscheduledWorkOrders.length} Items`}
                                </span>
                            </div>

                            {/* Task / Orders List */}
                            <div className="unscheduled-list">
                                {isFirstLoad ? (
                                    <StyledLoading
                                        variant="card"
                                        size="sm"
                                        badge={sidebarTab === 'selected_day' ? 'Day Schedule' : 'Intake Queue'}
                                        icon="calendar_month"
                                        message={sidebarTab === 'selected_day' ? 'Loading scheduled tasks...' : 'Loading unscheduled backlog...'}
                                        subtitle="Syncing bay assignments and queued work orders"
                                    />
                                ) : sidebarTab === 'selected_day' ? (
                                    tasksForSelectedDay.length === 0 ? (
                                        <div className="empty-unscheduled">
                                            <CalendarMonthIcon style={{ fontSize: '36px', opacity: 0.4 }} />
                                            <p style={{ marginTop: '8px' }}>No tasks scheduled for {selectedDayTitle}.</p>
                                            <button
                                                type="button"
                                                className="quick-add-task-btn"
                                                onClick={() => {
                                                    setAppointForm((prev) => ({ ...prev, appointment_date: selectedDate }));
                                                    setIsAppointModalOpen(true);
                                                }}
                                            >
                                                <AddIcon fontSize="small" />
                                                <span>Book a bay</span>
                                            </button>
                                        </div>
                                    ) : (
                                        tasksForSelectedDay.map((task) => (
                                            <div key={task.task_id} className="draggable-card active-card-border">
                                                <div className="card-top">
                                                    <span className="wo-code font-mono">
                                                        {task.work_order_id || task.task_id}
                                                    </span>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                        <span
                                                            className={`priority-badge badge-${task.priority === 'urgent' || task.priority === 'high'
                                                                    ? 'error'
                                                                    : task.priority === 'low'
                                                                        ? 'success'
                                                                        : 'pending'
                                                                }`}
                                                        >
                                                            {(task.priority || 'standard').toUpperCase()}
                                                        </span>
                                                        <button
                                                            type="button"
                                                            className="btn-card-del"
                                                            title="Edit / Reschedule task"
                                                            style={{ color: 'var(--success)' }}
                                                            onClick={(e) => handleOpenEditTask(task, e)}
                                                        >
                                                            <EditIcon fontSize="inherit" />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="btn-card-del"
                                                            title="Delete task"
                                                            onClick={(e) => handleDeleteTask(task.task_id, e)}
                                                        >
                                                            <DeleteIcon fontSize="inherit" />
                                                        </button>
                                                    </div>
                                                </div>

                                                <h4 className="wo-title">{describeTask(task).service || describeTask(task).title}</h4>
                                                {task.make && (
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', margin: '4px 0' }}>
                                                        <VehicleVisual
                                                            type={task.vehicle_type}
                                                            make={task.make}
                                                            model={task.model}
                                                            size="xs"
                                                            showBadge={false}
                                                        />
                                                        <p className="wo-vehicle" style={{ margin: 0 }}>
                                                            {task.year} {task.make} {task.model}
                                                            {task.license_plate ? ` (${task.license_plate})` : ''}
                                                        </p>
                                                    </div>
                                                )}

                                                <div className="card-bottom">
                                                    <div className="meta-tag">
                                                        <AccessTimeIcon fontSize="inherit" />
                                                        <span>
                                                            {task.start_time || '09:00'} - {task.end_time || '11:00'}
                                                        </span>
                                                    </div>
                                                    <div className="meta-tag">
                                                        <PersonIcon fontSize="inherit" />
                                                        <span>{task.assigned_staff_name || 'Unassigned'}</span>
                                                    </div>
                                                    {task.bay_assigned && (
                                                        <div className="meta-tag font-mono text-yellow">
                                                            <span>Bay {task.bay_assigned}</span>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        ))
                                    )
                                ) : (
                                    /* Unscheduled Work Orders Tab */
                                    unscheduledWorkOrders.length === 0 ? (
                                        <div className="empty-unscheduled">
                                            <span>All active work orders have been scheduled!</span>
                                        </div>
                                    ) : (
                                        unscheduledWorkOrders.map((item) => (
                                            <div
                                                key={item.work_order_id}
                                                className="draggable-card"
                                                onClick={() => {
                                                    setAppointForm((prev) => ({
                                                        ...prev,
                                                        work_order_id: item.work_order_id,
                                                        appointment_date: selectedDate,
                                                    }));
                                                    setIsAppointModalOpen(true);
                                                }}
                                            >
                                                <div className="card-top">
                                                    <span className="wo-code font-mono">{item.work_order_id}</span>
                                                    <span className={`priority-badge ${item.status === 'diagnosed' ? 'car-badge-diagnosed' : 'car-badge-received'}`}>
                                                        {(item.status || 'received').toUpperCase()}
                                                    </span>
                                                </div>

                                                <h4 className="wo-title">
                                                    {item.initial_observations || 'Vehicle Intake Scheduled'}
                                                </h4>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', margin: '4px 0' }}>
                                                    <VehicleVisual
                                                        type={item.vehicle_type}
                                                        make={item.make}
                                                        model={item.model}
                                                        size="xs"
                                                        showBadge={false}
                                                    />
                                                    <p className="wo-vehicle" style={{ margin: 0 }}>
                                                        {item.year} {item.make} {item.model} - {item.owner_name}
                                                    </p>
                                                </div>

                                                <div className="card-bottom">
                                                    <div className="meta-tag">
                                                        <DirectionsCarIcon fontSize="inherit" />
                                                        <span>{item.license_plate || item.vin}</span>
                                                    </div>
                                                    <div className="meta-tag text-yellow font-mono">
                                                        <span>+ Appoint to Bay</span>
                                                    </div>
                                                </div>
                                            </div>
                                        ))
                                    )
                                )}
                            </div>
                        </div>
                    </aside>}

                    {/* Calendar Workspace */}
                    <section className="calendar-panel">
                        <div className="calendar-toolbar">
                            <div className="toolbar-left">
                                <div className="date-nav-group">
                                    <button type="button" className="nav-arrow-btn" onClick={() => setSelectedDate(stepDate(selectedDate, layout.view, -1))} aria-label="Previous">
                                        <span className="material-symbols-outlined">chevron_left</span>
                                    </button>
                                    <button type="button" className="current-week-label-btn" onClick={() => setSelectedDate(todayStr)}>
                                        {todayLabel}
                                    </button>
                                    <button type="button" className="nav-arrow-btn" onClick={() => setSelectedDate(stepDate(selectedDate, layout.view, 1))} aria-label="Next">
                                        <span className="material-symbols-outlined">chevron_right</span>
                                    </button>
                                </div>
                                <h2 className="calendar-date-heading" aria-live="polite">{periodTitle(selectedDate, layout.view)}</h2>
                            </div>

                            <div className="toolbar-right">
                                <div className="sv-switch" role="group" aria-label="Schedule view">
                                    {VIEWS.map((v) => (
                                        <button key={v.id} type="button" aria-pressed={layout.view === v.id} title={v.hint} onClick={() => changeLayout({ view: v.id })}>
                                            <span className="material-symbols-outlined">{v.icon}</span>
                                            <span>{v.label}</span>
                                        </button>
                                    ))}
                                </div>
                                <button type="button" className="sv-customize" aria-expanded={isLayoutOpen} onClick={() => setIsLayoutOpen((open) => !open)}>
                                    <span className="material-symbols-outlined">tune</span>
                                    <span>Customize</span>
                                </button>
                                <button
                                    type="button"
                                    className="primary-btn"
                                    onClick={() => {
                                        setTaskForm((prev) => ({ ...prev, scheduled_date: selectedDate }));
                                        setIsModalOpen(true);
                                    }}
                                >
                                    <span className="material-symbols-outlined">add</span>
                                    <span>Quick task</span>
                                </button>
                            </div>
                        </div>

                        <div className="sv-legend" aria-label="What the colors mean">
                            {legend.map((item) => (
                                <span key={item.label} className={`tone-${item.tone}`}><i />{item.label}</span>
                            ))}
                        </div>

                        {isFirstLoad ? (
                            <div style={{ padding: '24px' }}>
                                <StyledLoading
                                    variant="card"
                                    size="md"
                                    badge="Schedule"
                                    icon="calendar_month"
                                    message="Loading the schedule..."
                                    subtitle="Bays, bookings and technicians"
                                />
                            </div>
                        ) : (
                            <ScheduleViews
                                layout={layout}
                                hours={workingHours}
                                bays={bays}
                                staff={staffList}
                                tasks={visibleTasks}
                                selectedDate={selectedDate}
                                todayStr={todayStr}
                                toneOf={toneOf}
                                onSelectDay={setSelectedDate}
                                onOpenDay={openDay}
                                onOpenTask={handleOpenEditTask}
                                onBook={openBooking}
                                onDetails={handleOpenBayDetails}
                            />
                        )}
                    </section>
                </main>
            </div>

            {isLayoutOpen && (
                <ScheduleLayoutPanel
                    layout={layout}
                    onChange={changeLayout}
                    onClose={() => setIsLayoutOpen(false)}
                    saveState={saveState}
                    onRetry={retrySave}
                />
            )}

            {/* ==================================================== */}
            {/* MODAL 1: APPOINT CAR TO BAY */}
            {/* ==================================================== */}
            {isAppointModalOpen && (
                <div className="schedule-modal-overlay">
                    <div className="schedule-modal-content" style={{ maxWidth: '640px' }}>
                        <div className="modal-header">
                            <div className="modal-title-group">
                                <span className="material-symbols-outlined modal-icon" style={{}}>car_repair</span>
                                <div>
                                    <h3 className="modal-title">Book a bay</h3>
                                    <p className="modal-subtitle">Reserve or re-schedule a workshop bay slot for vehicles in Received, Diagnosed, or Scheduled phase</p>
                                </div>
                            </div>
                            <button type="button" className="modal-close-btn" onClick={() => setIsAppointModalOpen(false)}>
                                <CloseIcon />
                            </button>
                        </div>

                        <form onSubmit={handleAdminAppoint} className="schedule-modal-form">
                            {/* Step 1: Select Eligible Car */}
                            <div className="form-group grid-full">
                                <label>1. Select car (received, diagnosed, or scheduled) *</label>
                                {eligibleWorkOrders.length === 0 ? (
                                    <div style={{ padding: '16px', background: 'rgba(180, 35, 24, 0.09)', border: '1px solid rgba(180, 35, 24, 0.36)', borderRadius: '8px', color: 'var(--danger)', fontSize: '13px' }}>
                                        No cars currently eligible for appointment booking. Cars must be in intake before booking a bay appointment.
                                    </div>
                                ) : (
                                    <div className="eligible-cars-list">
                                        {eligibleWorkOrders.map((wo) => {
                                            const isSelected = appointForm.work_order_id === wo.work_order_id;
                                            const isScheduled = wo.status === 'scheduled' || wo.is_scheduled;
                                            return (
                                                <div
                                                    key={wo.work_order_id}
                                                    className={`eligible-car-card ${isSelected ? 'selected' : ''}`}
                                                    onClick={() => setAppointForm((prev) => ({ ...prev, work_order_id: wo.work_order_id }))}
                                                >
                                                    <div>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                            <strong style={{ color: 'var(--text-main)' }}>{wo.year} {wo.make} {wo.model}</strong>
                                                            <span className="font-mono text-yellow" style={{ fontSize: '12px' }}>({wo.license_plate})</span>
                                                            <span className={isScheduled ? 'car-badge-scheduled' : wo.status === 'diagnosed' ? 'car-badge-diagnosed' : 'car-badge-received'}>
                                                                {isScheduled ? 'SCHEDULED' : (wo.status || 'received').toUpperCase()}
                                                            </span>
                                                        </div>
                                                        <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                                                            WO: {wo.work_order_id} • Owner: {wo.owner_name} {wo.initial_observations ? `• "${wo.initial_observations.slice(0, 45)}..."` : ''}
                                                        </div>
                                                        {isScheduled && (
                                                            <div style={{ fontSize: '11px', color: 'var(--success)', marginTop: '3px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                                <span></span>
                                                                <span>
                                                                    <strong>Scheduled:</strong> {wo.appointment_bay_name || wo.bay_assigned || 'Bay'}
                                                                    {wo.appointment_date ? ` • ${wo.appointment_date}` : ''}
                                                                    {wo.appointment_start_time ? ` (${wo.appointment_start_time} - ${wo.appointment_end_time})` : ''}
                                                                </span>
                                                            </div>
                                                        )}
                                                    </div>
                                                    {isSelected && <CheckCircleIcon style={{ color: 'var(--success)', fontSize: '20px' }} />}
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                                {selectedWoObj && (
                                    <div style={{
                                        marginTop: '8px',
                                        padding: '10px 14px',
                                        background: selectedWoObj.is_scheduled || selectedWoObj.status === 'scheduled' ? 'rgba(22, 179, 127, 0.108)' : 'rgba(194, 65, 12, 0.085)',
                                        border: `1px solid ${selectedWoObj.is_scheduled || selectedWoObj.status === 'scheduled' ? 'rgba(22, 179, 127, 0.36)' : 'rgba(194, 65, 12, 0.3)'}`,
                                        borderRadius: '8px',
                                        fontSize: '12px',
                                        color: selectedWoObj.is_scheduled || selectedWoObj.status === 'scheduled' ? 'var(--success)' : 'var(--accent-yellow)',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '12px',
                                    }}>
                                        <VehicleVisual
                                            type={selectedWoObj.vehicle_type}
                                            make={selectedWoObj.make}
                                            model={selectedWoObj.model}
                                            size="sm"
                                            showBadge={true}
                                        />
                                        <div style={{ flex: 1 }}>
                                            <div>
                                                {selectedWoObj.is_scheduled || selectedWoObj.status === 'scheduled' ? 'Re-Appointing / Rescheduling:' : 'Appointing:'} <strong>{selectedWoObj.year} {selectedWoObj.make} {selectedWoObj.model}</strong> (Plate: {selectedWoObj.license_plate}) • Owner: {selectedWoObj.owner_name}
                                            </div>
                                            {(selectedWoObj.is_scheduled || selectedWoObj.status === 'scheduled') && (
                                                <div style={{ marginTop: '4px', fontSize: '11px', color: 'rgba(16, 24, 32, 0.85)' }}>
                                                    ℹ Currently scheduled for <strong>{selectedWoObj.appointment_bay_name || selectedWoObj.bay_assigned}</strong> on <strong>{selectedWoObj.appointment_date}</strong> ({selectedWoObj.appointment_start_time} - {selectedWoObj.appointment_end_time}). Selecting a slot below will update its appointment.
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Step 2: Select Bay & Date */}
                            <div className="form-grid-2col">
                                <div className="form-group">
                                    <label htmlFor="appoint_bay">2. Target workshop bay *</label>
                                    <select
                                        id="appoint_bay"
                                        value={appointForm.bay_id}
                                        onChange={(e) => setAppointForm((prev) => ({ ...prev, bay_id: e.target.value, start_time: '', end_time: '' }))}
                                        required
                                    >
                                        {bays.map((b) => (
                                            <option key={b.bay_id || b.id} value={b.bay_id || b.id}>
                                                {b.bay_name || b.label} ({b.opening_time || '08:00'} - {b.closing_time || '18:00'})
                                            </option>
                                        ))}
                                    </select>
                                </div>

                                <div className="form-group">
                                    <label htmlFor="appoint_date">3. Appointment date *</label>
                                    <input
                                        type="date"
                                        id="appoint_date"
                                        value={appointForm.appointment_date}
                                        onChange={(e) => setAppointForm((prev) => ({ ...prev, appointment_date: e.target.value, start_time: '', end_time: '' }))}
                                        className="font-mono"
                                        required
                                    />
                                </div>
                            </div>

                            {/* Step 3: Real-Time Interactive Slot Picker */}
                            <div className="form-group grid-full">
                                <div className="slots-container-title">
                                    <span>4. SELECT AVAILABLE BAY TIME SLOT *</span>
                                    {appointForm.start_time && (
                                        <span style={{ color: 'var(--success)', fontWeight: '700' }}>
                                            Selected: {appointForm.start_time} - {appointForm.end_time}
                                        </span>
                                    )}
                                </div>

                                {isSlotsLoading ? (
                                    <StyledLoading
                                        variant="inline"
                                        size="sm"
                                        badge=""
                                        subtitle=""
                                        icon="schedule"
                                        message="Loading available bay slots..."
                                    />
                                ) : availableSlots.length === 0 ? (
                                    <div style={{ textAlign: 'center', padding: '20px', color: 'var(--text-muted)' }}>
                                        No slots available for this bay on this date.
                                    </div>
                                ) : (
                                    <div className="slots-grid">
                                        {availableSlots.map((slot) => {
                                            const isSelected = appointForm.start_time === slot.start_time && appointForm.end_time === slot.end_time;
                                            const statusClass = slot.is_available
                                                ? isSelected ? 'selected' : 'available'
                                                : slot.is_past ? 'disabled' : 'booked';

                                            return (
                                                <button
                                                    type="button"
                                                    key={slot.slot_id}
                                                    disabled={!slot.is_available}
                                                    className={`slot-pill ${statusClass}`}
                                                    onClick={() => {
                                                        if (slot.is_available) {
                                                            setAppointForm((prev) => ({
                                                                ...prev,
                                                                start_time: slot.start_time,
                                                                end_time: slot.end_time,
                                                            }));
                                                        }
                                                    }}
                                                    title={slot.occupant ? `Booked by ${slot.occupant.make || ''} ${slot.occupant.model || ''} (${slot.occupant.license_plate || 'In-Bay'})` : 'Available for appointment'}
                                                >
                                                    <span style={{ fontWeight: '700' }}>{slot.start_time} - {slot.end_time}</span>
                                                    <span className="slot-badge">
                                                        {slot.is_available
                                                            ? isSelected ? '✓ Selected' : 'Available'
                                                            : slot.is_past ? 'Past' : (slot.occupant?.license_plate || 'Booked')}
                                                    </span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>

                            {/* Step 4: Technician & Observations */}
                            <div className="form-grid-2col">
                                <div className="form-group">
                                    <label htmlFor="appoint_tech">Assign technician (optional)</label>
                                    <select
                                        id="appoint_tech"
                                        value={appointForm.assigned_staff_id}
                                        onChange={(e) => setAppointForm((prev) => ({ ...prev, assigned_staff_id: e.target.value }))}
                                    >
                                        <option value="">-- No Specific Technician --</option>
                                        {staffList.filter((s) => s.is_active !== false).map((st) => (
                                            <option key={st.staff_id} value={st.staff_id}>
                                                {st.full_name} ({st.role})
                                            </option>
                                        ))}
                                    </select>
                                </div>

                                <div className="form-group">
                                    <label htmlFor="appoint_service">Service objective</label>
                                    <input
                                        type="text"
                                        id="appoint_service"
                                        value={appointForm.service_type}
                                        onChange={(e) => setAppointForm((prev) => ({ ...prev, service_type: e.target.value }))}
                                        placeholder="e.g. Diagnostic & Repair Intake"
                                    />
                                </div>
                            </div>

                            <div className="modal-actions">
                                <button type="button" className="btn-modal-cancel" onClick={() => setIsAppointModalOpen(false)}>
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    className="btn-modal-submit"
                                    disabled={isAppointing || !appointForm.work_order_id || !appointForm.start_time}
                                    style={{ background: 'linear-gradient(135deg, var(--success) 0%, var(--success) 100%)', color: '#FFFFFF' }}
                                >
                                    {isAppointing ? 'Confirming Appointment...' : 'Confirm Bay Appointment'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* ==================================================== */}
            {/* MODAL 2: WORKSHOP BAY CONFIGURATION & TIMINGS (ADMIN) */}
            {/* ==================================================== */}
            {isBayConfigOpen && (
                <div className="schedule-modal-overlay">
                    <div className="schedule-modal-content" style={{ maxWidth: '640px' }}>
                        <div className="modal-header">
                            <div className="modal-title-group">
                                <span className="material-symbols-outlined modal-icon" style={{ color: 'var(--accent-yellow)' }}>settings</span>
                                <div>
                                    <h3 className="modal-title">Bays and opening hours</h3>
                                    <p className="modal-subtitle">Configure bays, daily operating hours, and active statuses</p>
                                </div>
                            </div>
                            <button type="button" className="modal-close-btn" onClick={() => setIsBayConfigOpen(false)}>
                                <CloseIcon />
                            </button>
                        </div>

                        <div className="schedule-modal-form">
                            {/* Workshop Shifts & Breaks Shortcut */}
                            <div style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                background: 'rgba(194, 65, 12, 0.068)',
                                border: '1px solid rgba(194, 65, 12, 0.375)',
                                borderRadius: '10px',
                                padding: '12px 16px',
                                marginBottom: '16px',
                            }}>
                                <div>
                                    <div style={{ fontSize: '13px', fontWeight: '800', color: 'var(--accent)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                        <span>Workshop Operating Shifts & Breaks</span>
                                    </div>
                                    <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '3px' }}>
                                        Configure morning/evening shift windows and afternoon breaks in Workshop Settings
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    className="btn-modal-cancel"
                                    style={{
                                        fontSize: '11px',
                                        padding: '6px 14px',
                                        background: 'var(--accent)',
                                        color: '#FFFFFF',
                                        fontWeight: '800',
                                        border: 'none',
                                        cursor: 'pointer',
                                    }}
                                    onClick={() => {
                                        setIsBayConfigOpen(false);
                                        openSettingsModal();
                                    }}
                                >
                                    Configure Timings
                                </button>
                            </div>

                            {/* Current Bays List */}
                            <label style={{ fontSize: '11px', fontWeight: '700', color: 'var(--text-muted)', marginBottom: '8px' }}>
                                CURRENT WORKSHOP BAYS ({bays.length})
                            </label>
                            <div className="bays-list-admin">
                                {bays.map((b) => (
                                    <div key={b.bay_id || b.id} className="bay-config-card">
                                        <div>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                <span className="bay-badge-tag">{b.bay_id || b.id}</span>
                                                <strong style={{ color: 'var(--text-main)', fontSize: '14px' }}>{b.bay_name || b.label}</strong>
                                                <span className={`priority-badge ${b.is_active !== false ? 'badge-success' : 'badge-error'}`}>
                                                    {b.is_active !== false ? 'ACTIVE' : 'MAINTENANCE'}
                                                </span>
                                            </div>
                                            <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '4px' }}>
                                                Hours: {b.opening_time || '08:00'} - {b.closing_time || '18:00'} • Slot Duration: {b.slot_duration_minutes || 60}m
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            className="btn-modal-cancel"
                                            style={{ height: '32px', padding: '0 12px', fontSize: '11px' }}
                                            onClick={() => handleToggleBayStatus(b)}
                                        >
                                            {b.is_active !== false ? 'Set Maintenance' : 'Reactivate'}
                                        </button>
                                    </div>
                                ))}
                            </div>

                            {/* Add New Bay Section */}
                            <form onSubmit={handleCreateBay} style={{ borderTop: '1px solid var(--border-glass)', paddingTop: '16px' }}>
                                <label style={{ fontSize: '12px', fontWeight: '700', color: 'var(--accent-yellow)', display: 'block', marginBottom: '12px' }}>
                                    + Add new workshop bay
                                </label>
                                <div className="form-grid-2col">
                                    <div className="form-group">
                                        <label htmlFor="new_bay_name">Bay name *</label>
                                        <input
                                            type="text"
                                            id="new_bay_name"
                                            placeholder="e.g. Bay 4 - EV & Hybrid"
                                            value={newBayForm.bay_name}
                                            onChange={(e) => setNewBayForm((prev) => ({ ...prev, bay_name: e.target.value }))}
                                            required
                                        />
                                    </div>
                                    <div className="form-group">
                                        <label htmlFor="new_bay_type">Specialty / type</label>
                                        <select
                                            id="new_bay_type"
                                            value={newBayForm.bay_type}
                                            onChange={(e) => setNewBayForm((prev) => ({ ...prev, bay_type: e.target.value }))}
                                        >
                                            <option value="general">General Repair</option>
                                            <option value="heavy_repair">Heavy Repair & Lift</option>
                                            <option value="diagnostics">Diagnostics & Electrical</option>
                                            <option value="express">Express Lube & Tires</option>
                                            <option value="ev_hybrid">EV & Hybrid Tech</option>
                                            <option value="alignment">Wheel Alignment</option>
                                        </select>
                                    </div>
                                    <div className="form-group">
                                        <label htmlFor="new_bay_open">Opening time</label>
                                        <input
                                            type="time"
                                            id="new_bay_open"
                                            value={newBayForm.opening_time}
                                            onChange={(e) => setNewBayForm((prev) => ({ ...prev, opening_time: e.target.value }))}
                                            className="font-mono"
                                        />
                                    </div>
                                    <div className="form-group">
                                        <label htmlFor="new_bay_close">Closing time</label>
                                        <input
                                            type="time"
                                            id="new_bay_close"
                                            value={newBayForm.closing_time}
                                            onChange={(e) => setNewBayForm((prev) => ({ ...prev, closing_time: e.target.value }))}
                                            className="font-mono"
                                        />
                                    </div>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '12px' }}>
                                    <button type="submit" className="btn-modal-submit" disabled={isCreatingBay}>
                                        {isCreatingBay ? 'Saving Bay...' : '+ Add Bay'}
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                </div>
            )}

            {/* ==================================================== */}
            {/* MODAL 3: QUICK TASK / GENERAL TASK MODAL            */}
            {/* ==================================================== */}
            {isModalOpen && (
                <div className="schedule-modal-overlay">
                    <div className="schedule-modal-content">
                        <div className="modal-header">
                            <div className="modal-title-group">
                                <span className="material-symbols-outlined modal-icon">event_note</span>
                                <div>
                                    <h3 className="modal-title">New task</h3>
                                    <p className="modal-subtitle">Assign bay, mechanic, and time slot for vehicle service</p>
                                </div>
                            </div>
                            <button type="button" className="modal-close-btn" onClick={() => setIsModalOpen(false)}>
                                <CloseIcon />
                            </button>
                        </div>

                        <form onSubmit={handleCreateTask} className="schedule-modal-form">
                            <div className="form-grid-2col">
                                <div className="form-group grid-full">
                                    <label htmlFor="task_title">Task title / short description *</label>
                                    <input
                                        type="text"
                                        id="task_title"
                                        name="task_title"
                                        placeholder="e.g. Transmission Rebuild & Fluid Flush"
                                        value={taskForm.task_title}
                                        onChange={handleFormChange}
                                        required
                                        autoFocus
                                    />
                                </div>

                                <div className="form-group">
                                    <label htmlFor="scheduled_date">Scheduled date *</label>
                                    <input
                                        type="date"
                                        id="scheduled_date"
                                        name="scheduled_date"
                                        value={taskForm.scheduled_date}
                                        onChange={handleFormChange}
                                        className="font-mono"
                                        required
                                    />
                                </div>

                                <div className="form-group">
                                    <label htmlFor="priority">Priority level *</label>
                                    <select
                                        id="priority"
                                        name="priority"
                                        value={taskForm.priority}
                                        onChange={handleFormChange}
                                    >
                                        {PRIORITY_OPTIONS.map((p) => (
                                            <option key={p.value} value={p.value}>{p.label}</option>
                                        ))}
                                    </select>
                                </div>

                                <div className="form-group">
                                    <label htmlFor="start_time">Start time</label>
                                    <input
                                        type="time"
                                        id="start_time"
                                        name="start_time"
                                        value={taskForm.start_time}
                                        onChange={handleFormChange}
                                        className="font-mono"
                                    />
                                </div>

                                <div className="form-group">
                                    <label htmlFor="end_time">End time</label>
                                    <input
                                        type="time"
                                        id="end_time"
                                        name="end_time"
                                        value={taskForm.end_time}
                                        onChange={handleFormChange}
                                        className="font-mono"
                                    />
                                </div>

                                <div className="form-group">
                                    <label htmlFor="bay_assigned">Workshop bay *</label>
                                    <select
                                        id="bay_assigned"
                                        name="bay_assigned"
                                        value={taskForm.bay_assigned}
                                        onChange={handleFormChange}
                                    >
                                        {bays.map((bay) => (
                                            <option key={bay.bay_id || bay.id} value={bay.bay_id || bay.id}>
                                                {bay.name || bay.bay_id} - {bay.bay_name || bay.label}
                                            </option>
                                        ))}
                                    </select>
                                </div>

                                <div className="form-group">
                                    <label htmlFor="assigned_staff_id">Assigned mechanic</label>
                                    <select
                                        id="assigned_staff_id"
                                        name="assigned_staff_id"
                                        value={taskForm.assigned_staff_id}
                                        onChange={handleFormChange}
                                    >
                                        <option value="">-- Unassigned --</option>
                                        {staffList
                                            .filter((s) => s.is_active !== false)
                                            .map((staff) => (
                                                <option key={staff.staff_id} value={staff.staff_id}>
                                                    {staff.full_name} ({staff.role})
                                                </option>
                                            ))}
                                    </select>
                                </div>

                                <div className="form-group grid-full">
                                    <label htmlFor="task_description">Detailed instructions / parts needed</label>
                                    <textarea
                                        id="task_description"
                                        name="task_description"
                                        rows="2"
                                        placeholder="Specific diagnostic steps, torque specs, or customer requests..."
                                        value={taskForm.task_description}
                                        onChange={handleFormChange}
                                    ></textarea>
                                </div>
                            </div>

                            <div className="modal-actions">
                                <button type="button" className="btn-modal-cancel" onClick={() => setIsModalOpen(false)}>
                                    Cancel
                                </button>
                                <button type="submit" className="btn-modal-submit" disabled={isSubmitting}>
                                    {isSubmitting ? 'Scheduling...' : 'Confirm Schedule'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* ==================================================== */}
            {/* MODAL 3: EDIT / RESCHEDULE TASK */}
            {/* ==================================================== */}
            {isEditTaskModalOpen && (
                <div className="schedule-modal-overlay">
                    <div className="schedule-modal-content" style={{ maxWidth: '640px' }}>
                        <div className="modal-header">
                            <div className="modal-title-group">
                                <span className="material-symbols-outlined modal-icon" style={{}}>edit_calendar</span>
                                <div>
                                    <h3 className="modal-title">Edit or reschedule task</h3>
                                    <p className="modal-subtitle">
                                        Update bay, operating shift slot, priority, or technician assignment
                                        {editTaskForm.work_order_id ? ` (Work Order: ${editTaskForm.work_order_id})` : ''}
                                    </p>
                                </div>
                            </div>
                            <button type="button" className="modal-close-btn" onClick={() => setIsEditTaskModalOpen(false)}>
                                <CloseIcon />
                            </button>
                        </div>

                        <form onSubmit={handleSaveEditTask} className="schedule-modal-form">
                            <div className="form-group grid-full">
                                <label htmlFor="edit_task_title">Task title *</label>
                                <input
                                    type="text"
                                    id="edit_task_title"
                                    value={editTaskForm.task_title}
                                    onChange={(e) => setEditTaskForm((prev) => ({ ...prev, task_title: e.target.value }))}
                                    required
                                />
                            </div>

                            <div className="form-grid-2col">
                                <div className="form-group">
                                    <label htmlFor="edit_bay_assigned">Workshop bay *</label>
                                    <select
                                        id="edit_bay_assigned"
                                        value={editTaskForm.bay_assigned}
                                        onChange={(e) => {
                                            const bay = e.target.value;
                                            setEditTaskForm((prev) => ({ ...prev, bay_assigned: bay }));
                                            fetchSlotsForEditTask(bay, editTaskForm.scheduled_date);
                                        }}
                                        required
                                    >
                                        {bays.map((bay) => (
                                            <option key={bay.bay_id || bay.id} value={bay.bay_id || bay.id}>
                                                {bay.name || bay.bay_id} - {bay.bay_name || bay.label}
                                            </option>
                                        ))}
                                    </select>
                                </div>

                                <div className="form-group">
                                    <label htmlFor="edit_scheduled_date">Scheduled date *</label>
                                    <input
                                        type="date"
                                        id="edit_scheduled_date"
                                        value={editTaskForm.scheduled_date}
                                        onChange={(e) => {
                                            const d = e.target.value;
                                            setEditTaskForm((prev) => ({ ...prev, scheduled_date: d }));
                                            fetchSlotsForEditTask(editTaskForm.bay_assigned, d);
                                        }}
                                        className="font-mono"
                                        required
                                    />
                                </div>
                            </div>

                            {/* Slot Picker based on operating shift hours */}
                            <div className="form-group grid-full">
                                <div className="slots-container-title">
                                    <span>OPERATING SHIFTS / BAY SLOTS</span>
                                    {editTaskForm.start_time && (
                                        <span style={{ color: 'var(--success)', fontWeight: '700' }}>
                                            Current: {editTaskForm.start_time} - {editTaskForm.end_time}
                                        </span>
                                    )}
                                </div>

                                {isEditSlotsLoading ? (
                                    <StyledLoading
                                        variant="inline"
                                        size="sm"
                                        badge=""
                                        subtitle=""
                                        icon="schedule"
                                        message="Loading bay shift slots..."
                                    />
                                ) : editSlots.length > 0 ? (
                                    <div className="slots-grid">
                                        {editSlots.map((slot, idx) => {
                                            const isSelected =
                                                editTaskForm.start_time === slot.start_time &&
                                                editTaskForm.end_time === slot.end_time;
                                            const canSelect = Boolean(slot.is_available) || isSelected;
                                            const statusClass = slot.is_available
                                                ? (isSelected ? 'selected' : 'available')
                                                : isSelected
                                                  ? 'selected'
                                                  : slot.is_past
                                                    ? 'disabled'
                                                    : 'booked';

                                            return (
                                                <button
                                                    key={slot.slot_id || idx}
                                                    type="button"
                                                    disabled={!canSelect}
                                                    className={`slot-pill ${statusClass}`}
                                                    onClick={() => {
                                                        if (canSelect) {
                                                            setEditTaskForm((prev) => ({
                                                                ...prev,
                                                                start_time: slot.start_time,
                                                                end_time: slot.end_time,
                                                            }));
                                                        }
                                                    }}
                                                >
                                                    <span style={{ fontWeight: '700' }}>
                                                        {slot.time_label || `${slot.start_time} - ${slot.end_time}`}
                                                    </span>
                                                    <span className="slot-badge">
                                                        {isSelected
                                                            ? '✓ Selected'
                                                            : slot.is_available
                                                              ? 'Available'
                                                              : slot.is_past
                                                                ? 'Past'
                                                                : (slot.occupant?.license_plate || 'Booked')}
                                                    </span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                ) : (
                                    <div style={{ padding: '10px 14px', background: 'rgba(16, 24, 32, 0.025)', borderRadius: '6px', fontSize: '12px', color: 'var(--text-muted)' }}>
                                        No predefined slots available for this bay. Use manual times below.
                                    </div>
                                )}
                            </div>

                            <div className="form-grid-2col">
                                <div className="form-group">
                                    <label htmlFor="edit_start_time">Start time *</label>
                                    <input
                                        type="time"
                                        id="edit_start_time"
                                        value={editTaskForm.start_time}
                                        onChange={(e) => setEditTaskForm((prev) => ({ ...prev, start_time: e.target.value }))}
                                        className="font-mono"
                                        required
                                    />
                                </div>

                                <div className="form-group">
                                    <label htmlFor="edit_end_time">End time *</label>
                                    <input
                                        type="time"
                                        id="edit_end_time"
                                        value={editTaskForm.end_time}
                                        onChange={(e) => setEditTaskForm((prev) => ({ ...prev, end_time: e.target.value }))}
                                        className="font-mono"
                                        required
                                    />
                                </div>
                            </div>

                            <div className="form-grid-2col">
                                <div className="form-group">
                                    <label htmlFor="edit_priority">Priority</label>
                                    <select
                                        id="edit_priority"
                                        value={editTaskForm.priority}
                                        onChange={(e) => setEditTaskForm((prev) => ({ ...prev, priority: e.target.value }))}
                                    >
                                        {PRIORITY_OPTIONS.map((p) => (
                                            <option key={p.value} value={p.value}>{p.label}</option>
                                        ))}
                                    </select>
                                </div>

                                <div className="form-group">
                                    <label htmlFor="edit_assigned_staff_id">Assigned mechanic</label>
                                    <select
                                        id="edit_assigned_staff_id"
                                        value={editTaskForm.assigned_staff_id}
                                        onChange={(e) => setEditTaskForm((prev) => ({ ...prev, assigned_staff_id: e.target.value }))}
                                    >
                                        <option value="">-- Unassigned --</option>
                                        {staffList
                                            .filter((s) => s.is_active !== false)
                                            .map((staff) => (
                                                <option key={staff.staff_id} value={staff.staff_id}>
                                                    {staff.full_name} ({staff.role})
                                                </option>
                                            ))}
                                    </select>
                                </div>
                            </div>

                            <div className="form-group grid-full">
                                <label htmlFor="edit_task_description">Notes / instructions</label>
                                <textarea
                                    id="edit_task_description"
                                    rows="2"
                                    value={editTaskForm.task_description}
                                    onChange={(e) => setEditTaskForm((prev) => ({ ...prev, task_description: e.target.value }))}
                                    placeholder="Add any specific technician instructions or part notes..."
                                ></textarea>
                            </div>

                            <div className="modal-actions" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <button
                                    type="button"
                                    className="btn-modal-cancel"
                                    style={{ color: 'var(--danger)', borderColor: 'rgba(180, 35, 24, 0.48)' }}
                                    onClick={(e) => {
                                        if (window.confirm('Are you sure you want to remove this scheduled appointment/task?')) {
                                            handleDeleteTask(editTaskForm.task_id, e, true);
                                            setIsEditTaskModalOpen(false);
                                        }
                                    }}
                                >
                                    Delete Task / Free Bay
                                </button>
                                <div style={{ display: 'flex', gap: '8px' }}>
                                    <button type="button" className="btn-modal-cancel" onClick={() => setIsEditTaskModalOpen(false)}>
                                        Cancel
                                    </button>
                                    <button type="submit" className="btn-modal-submit" disabled={isSavingEditTask}>
                                        {isSavingEditTask ? 'Saving Changes...' : 'Save Schedule'}
                                    </button>
                                </div>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* ==================================================== */}
            {/* MODAL / OVERLAY: BAY SCHEDULE DETAILS & NORMAL VIEW */}
            {/* ==================================================== */}
            {selectedBayDetails && (
                <div className="schedule-modal-overlay" onClick={() => setSelectedBayDetails(null)}>
                    <div className="bay-details-modal-box" onClick={(e) => e.stopPropagation()}>
                        <div className="bay-details-modal-header">
                            <div className="bay-details-title-wrap">
                                <div className="bay-details-badge font-mono">
                                    {selectedBayDetails.bayId}
                                </div>
                                <div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                        <h3 className="bay-details-title">{selectedBayDetails.bayName}</h3>
                                        <span className="bay-details-count-chip font-mono">
                                            {selectedBayDetails.tasks.length} {selectedBayDetails.tasks.length === 1 ? 'Task Scheduled' : 'Tasks Scheduled'}
                                        </span>
                                    </div>
                                    <p className="bay-details-date-sub font-mono">
                                        {selectedBayDetails.dateLabel} ({selectedBayDetails.date})
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                className="btn-make-normal"
                                onClick={() => setSelectedBayDetails(null)}
                                title="Close details and return to calendar view"
                            >
                                <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>close</span>
                                <span>Normal View</span>
                            </button>
                        </div>

                        <div className="bay-details-modal-body custom-scrollbar">
                            {selectedBayDetails.tasks.length === 0 ? (
                                <div style={{ textAlign: 'center', padding: '40px 20px', color: 'var(--text-muted)' }}>
                                    <CalendarMonthIcon style={{ fontSize: '40px', opacity: 0.3 }} />
                                    <p style={{ marginTop: '8px' }}>No active tasks scheduled on this bay for this date.</p>
                                </div>
                            ) : (
                                <div className="bay-details-tasks-grid">
                                    {selectedBayDetails.tasks.map((task) => (
                                        <div key={task.task_id} className="bay-detail-task-card">
                                            <div className="bay-detail-card-top">
                                                <div className="bay-detail-time-tag font-mono">
                                                    {task.start_time || '09:00'} - {task.end_time || '11:00'}
                                                </div>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                    <span className={`priority-badge badge-${task.priority === 'urgent' || task.priority === 'high' ? 'error' : 'pending'}`}>
                                                        {task.priority?.toUpperCase()}
                                                    </span>
                                                    <span className="status-badge-mini font-mono">
                                                        {task.status?.toUpperCase()}
                                                    </span>
                                                </div>
                                            </div>

                                            <div className="bay-detail-card-mid">
                                                <div className="bay-detail-car-visual">
                                                    <VehicleVisual
                                                        type={task.vehicle_type}
                                                        make={task.make}
                                                        model={task.model}
                                                        size="sm"
                                                        showBadge={true}
                                                    />
                                                </div>
                                                <div className="bay-detail-car-info">
                                                    <h4 className="bay-detail-task-title">{task.task_title}</h4>
                                                    <div className="bay-detail-wo-link font-mono">
                                                        {task.work_order_id ? `Work Order: ${task.work_order_id}` : `Task: ${task.task_id}`}
                                                    </div>
                                                    <div className="bay-detail-car-meta">
                                                        <span className="font-mono text-yellow">
                                                            {task.year} {task.make} {task.model}
                                                        </span>
                                                        {task.license_plate && (
                                                            <span className="bay-detail-plate-pill font-mono">
                                                                {task.license_plate}
                                                            </span>
                                                        )}
                                                    </div>
                                                    {task.owner_name && (
                                                        <div className="bay-detail-owner font-mono">
                                                            Owner: {task.owner_name} {task.owner_phone ? `(${task.owner_phone})` : ''}
                                                        </div>
                                                    )}
                                                </div>
                                            </div>

                                            {task.task_description && (
                                                <div className="bay-detail-desc">
                                                    "{task.task_description}"
                                                </div>
                                            )}

                                            <div className="bay-detail-card-footer">
                                                <div className="bay-detail-tech">
                                                    <span className="material-symbols-outlined" style={{ fontSize: '14px' }}>person</span>
                                                    <span>Technician: {task.assigned_staff_name || 'Unassigned'}</span>
                                                </div>
                                                <div className="bay-detail-actions">
                                                    <button
                                                        type="button"
                                                        className="btn-detail-edit"
                                                        onClick={(e) => {
                                                            setSelectedBayDetails(null);
                                                            handleOpenEditTask(task, e);
                                                        }}
                                                    >
                                                        <span className="material-symbols-outlined" style={{ fontSize: '14px' }}>edit</span>
                                                        <span>Edit / Reschedule</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="btn-detail-delete"
                                                        onClick={(e) => handleDeleteTask(task.task_id, e)}
                                                    >
                                                        <span className="material-symbols-outlined" style={{ fontSize: '14px' }}>cancel</span>
                                                        <span>Cancel Task</span>
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>

                        <div className="bay-details-modal-footer">
                            <button
                                type="button"
                                className="btn-make-normal-footer"
                                onClick={() => setSelectedBayDetails(null)}
                            >
                                ← Return to Normal Calendar View
                            </button>
                            <button
                                type="button"
                                className="primary-btn"
                                onClick={() => {
                                    setAppointForm((prev) => ({
                                        ...prev,
                                        bay_id: selectedBayDetails.bayId,
                                        appointment_date: selectedBayDetails.date,
                                    }));
                                    setSelectedBayDetails(null);
                                    setIsAppointModalOpen(true);
                                }}
                            >
                                <span className="material-symbols-outlined">add_circle</span>
                                <span>Appoint Another Car</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}