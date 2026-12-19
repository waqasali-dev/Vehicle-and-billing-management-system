import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL } from '../config/api';
import AppShell from './AppShell';
import { useSearchParams } from 'react-router-dom';

const types = [
    ['next_service_free', 'Free next service (up to the value limit)'],
    ['percentage_off', 'Percentage off a service'],
    ['fixed_service_credit', 'Fixed service credit'],
    ['free_labor', 'Free labor credit'],
    ['parts_credit', 'Parts credit'],
    ['plan_credit', 'Plan credit'],
    ['extra_access', 'Extra staff or location access'],
];
const defaultProgram = { name: 'Garage referral program', is_active: true, qualification_rule: 'admin_confirmation', reward_type: 'fixed_service_credit', reward_value: 25, reward_currency: 'USD', reward_description: 'Credit toward the next qualifying service', minimum_invoice: 0, maximum_reward: 25, expires_after_days: 180, reward_referrer: true, reward_referred: false };
const input = { padding: 10, borderRadius: 6, border: '1px solid var(--line-strong)', background: 'var(--bg-surface)', color: 'var(--ink)', width: '100%', boxSizing: 'border-box' };

function ReferralCenter() {
    const { user, isAdmin } = useAuth();
    const [searchParams] = useSearchParams();
    const [program, setProgram] = useState(defaultProgram);
    const [myData, setMyData] = useState(null);
    const [referrals, setReferrals] = useState([]);
    const [claim, setClaim] = useState({ referrer_user_id: '', referred_user_id: '', note: '' });
    const [redeem, setRedeem] = useState({});
    const [referralCode, setReferralCode] = useState(searchParams.get('code') || '');
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');
    const [loading, setLoading] = useState(true);

    const load = useCallback(async () => {
        setLoading(true); setError('');
        try {
            const mineResponse = await fetch(`${API_BASE_URL}/referrals/me`);
            const mine = await mineResponse.json(); if (!mineResponse.ok) throw new Error(mine.error || 'Could not load referrals.'); setMyData(mine);
            if (isAdmin) {
                const [programResponse, listResponse] = await Promise.all([fetch(`${API_BASE_URL}/referrals/program`), fetch(`${API_BASE_URL}/referrals`)]);
                const p = await programResponse.json(); const l = await listResponse.json();
                if (!programResponse.ok) throw new Error(p.error || 'Could not load reward settings.');
                if (!listResponse.ok) throw new Error(l.error || 'Could not load the referral list.');
                setProgram({ ...defaultProgram, ...(p.program || {}) }); setReferrals(l.referrals || []);
            }
        } catch (e) { setError(e.message); } finally { setLoading(false); }
    }, [isAdmin]);
    useEffect(() => { load(); }, [load]);

    const saveProgram = async (event) => {
        event.preventDefault(); setError(''); setMessage('');
        try {
            const response = await fetch(`${API_BASE_URL}/referrals/program`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(program) });
            const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Referral settings could not be saved.');
            setProgram({ ...defaultProgram, ...data.program }); setMessage('Referral program saved. New referrals will use these reward terms.');
        } catch (e) { setError(e.message); }
    };

    const confirmReferral = async (event) => {
        event.preventDefault(); setError(''); setMessage('');
        try {
            const response = await fetch(`${API_BASE_URL}/referrals/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...claim, referrer_user_id: Number(claim.referrer_user_id), referred_user_id: Number(claim.referred_user_id) }) });
            const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Referral could not be confirmed.');
            setMessage(data.rewards_issued ? 'Referral confirmed and its reward entitlement was issued.' : 'Referral attribution saved. It will qualify when the referred customer pays their first invoice.');
            setClaim({ referrer_user_id: '', referred_user_id: '', note: '' }); await load();
        } catch (e) { setError(e.message); }
    };

    const redeemReward = async (rewardId) => {
        setError(''); setMessage('');
        try {
            const response = await fetch(`${API_BASE_URL}/referrals/rewards/${rewardId}/redeem`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ invoice_id: redeem[rewardId] }) });
            const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Reward could not be applied.');
            setMessage(`Credit applied to invoice ${data.invoice_id}.`); await load();
        } catch (e) { setError(e.message); }
    };

    const claimCode = async (event) => {
        event.preventDefault(); setError(''); setMessage('');
        try {
            const response = await fetch(`${API_BASE_URL}/referrals/claim`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ referral_code: referralCode }) });
            const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Referral code could not be claimed.');
            setMessage(data.message); setReferralCode(''); await load();
        } catch (e) { setError(e.message); }
    };

    const update = (field, value) => setProgram((current) => ({ ...current, [field]: value }));
    const fmtReward = (reward) => {
        const terms = reward.reward_snapshot || {};
        return `${terms.reward_description || reward.reward_type} · ${terms.reward_value ?? ''} ${terms.reward_currency || ''}`;
    };
    if (loading) return <main style={{ padding: 28 }}>Loading referral details…</main>;
    return <main style={{ maxWidth: 1120, margin: '24px auto', padding: '0 20px', color: 'var(--ink)' }}>
        <h1>{isAdmin ? 'Referral program' : 'My referrals'}</h1>
        <p>Referrals are linked to account IDs inside this garage. An admin confirms both IDs so rewards go to the right customer.</p>
        {message && <p role="status" style={{ color: 'var(--accent)' }}>{message}</p>}{error && <p role="alert" style={{ color: 'var(--danger)' }}>{error}</p>}
        {myData && <section style={{ padding: 18, border: '1px solid var(--line)', borderRadius: 8, background: 'var(--bg-surface)' }}>
            <h2 style={{ marginTop: 0 }}>Your referral details</h2>
            <p>Your user ID: <strong>{myData.user_id || user?.user_id}</strong></p>
            {myData.referral_code && <><p>Your referral code: <strong>{myData.referral_code}</strong></p>
            <p>Share this page: <a href={`${window.location.origin}/referrals?code=${encodeURIComponent(myData.referral_code)}`}>{window.location.origin}/referrals?code={myData.referral_code}</a></p>
            <p>Share your code with another garage customer. They can enter it here, or the garage admin can add both user IDs to confirm the referral manually.</p></>}
            {user?.role === 'car_owner' && <form onSubmit={claimCode} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}><input style={{ ...input, maxWidth: 260 }} placeholder="Referral code" value={referralCode} onChange={(e) => setReferralCode(e.target.value.toUpperCase())} required /><button style={{ padding: 10, borderRadius: 8 }}>Claim a referral code</button></form>}
            {myData.referrals?.length > 0 ? <div style={{ overflowX: 'auto' }}><table className="stack-table" style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr><th align="left">Referral</th><th align="left">Status</th><th align="left">Added</th></tr></thead><tbody>{myData.referrals.map((r) => <tr key={r.referral_id}><td data-label="Referral" data-place="title" style={{ padding: 8 }}>{r.referrer_name} → {r.referred_name}</td><td data-label="Status">{r.status}</td><td data-label="Added">{new Date(r.created_at).toLocaleDateString()}</td></tr>)}</tbody></table></div> : <p>No referral has been recorded for your account yet.</p>}
            <h3>Reward history</h3>
            {myData.rewards?.length ? myData.rewards.map((r) => <div key={r.reward_id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '10px 0', borderTop: '1px solid var(--line)' }}><span>{fmtReward(r)} — <strong>{r.status}</strong></span>{isAdmin && r.status === 'available' && <><input style={{ ...input, width: 180 }} placeholder="Pending invoice ID" value={redeem[r.reward_id] || ''} onChange={(e) => setRedeem((x) => ({ ...x, [r.reward_id]: e.target.value }))} /><button onClick={() => redeemReward(r.reward_id)}>Apply to invoice</button></>}</div>) : <p>No rewards are available yet.</p>}
        </section>}
        {isAdmin && <>
            <form onSubmit={saveProgram} style={{ marginTop: 20, padding: 20, display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 14, border: '1px solid var(--line)', borderRadius: 8, background: 'var(--bg-surface)' }}>
                <h2 style={{ gridColumn: '1/-1', margin: 0 }}>Choose the reward and when it is earned</h2>
                <label style={{ gridColumn: '1/-1' }}>Program name<input style={{ ...input, marginTop: 6 }} value={program.name} onChange={(e) => update('name', e.target.value)} /></label>
                <label>Reward<select style={input} value={program.reward_type} onChange={(e) => update('reward_type', e.target.value)}>{types.map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                <label>Reward value or percentage<input style={input} type="number" min="0.01" step="0.01" value={program.reward_value} onChange={(e) => update('reward_value', Number(e.target.value))} /></label>
                <label>Currency code<input style={input} maxLength={3} value={program.reward_currency} onChange={(e) => update('reward_currency', e.target.value.toUpperCase())} /></label>
                <label>Maximum credit<input style={input} type="number" min="0" step="0.01" value={program.maximum_reward ?? ''} onChange={(e) => update('maximum_reward', e.target.value === '' ? null : Number(e.target.value))} /></label>
                <label>Minimum invoice amount<input style={input} type="number" min="0" step="0.01" value={program.minimum_invoice} onChange={(e) => update('minimum_invoice', Number(e.target.value))} /></label>
                <label>Reward expiry (days)<input style={input} type="number" min="1" max="3650" value={program.expires_after_days} onChange={(e) => update('expires_after_days', Number(e.target.value))} /></label>
                <label>How it qualifies<select style={input} value={program.qualification_rule} onChange={(e) => update('qualification_rule', e.target.value)}><option value="admin_confirmation">Admin confirms the referral</option><option value="first_paid_invoice">Referred customer pays their first invoice</option></select></label>
                <label>Description<input style={input} maxLength={500} value={program.reward_description} onChange={(e) => update('reward_description', e.target.value)} /></label>
                <label><input type="checkbox" checked={program.is_active} onChange={(e) => update('is_active', e.target.checked)} /> Program enabled</label>
                <label><input type="checkbox" checked={program.reward_referrer} onChange={(e) => update('reward_referrer', e.target.checked)} /> Reward the referring user</label>
                <label><input type="checkbox" checked={program.reward_referred} onChange={(e) => update('reward_referred', e.target.checked)} /> Reward the new customer too</label>
                <button className="plain-primary" style={{ gridColumn: '1/-1', padding: 12, borderRadius: 8, background: 'var(--accent)', fontWeight: 700 }}>Save referral reward settings</button>
            </form>
            <form onSubmit={confirmReferral} style={{ marginTop: 20, padding: 20, display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(210px,1fr))', gap: 14, border: '1px solid var(--line)', borderRadius: 8, background: 'var(--bg-surface)' }}>
                <h2 style={{ gridColumn: '1/-1', margin: 0 }}>Confirm who referred a customer</h2>
                <label>Referring user ID<input style={input} type="number" min="1" value={claim.referrer_user_id} onChange={(e) => setClaim((c) => ({ ...c, referrer_user_id: e.target.value }))} required /></label>
                <label>Referred customer user ID<input style={input} type="number" min="1" value={claim.referred_user_id} onChange={(e) => setClaim((c) => ({ ...c, referred_user_id: e.target.value }))} required /></label>
                <label>Note (optional)<input style={input} maxLength={500} value={claim.note} onChange={(e) => setClaim((c) => ({ ...c, note: e.target.value }))} /></label>
                <button style={{ padding: 12, borderRadius: 8 }}>Confirm referral</button>
            </form>
            <section style={{ marginTop: 20, padding: 20, border: '1px solid var(--line)', borderRadius: 8, background: 'var(--bg-surface)' }}>
                <h2 style={{ marginTop: 0 }}>Garage referral history</h2>
                {referrals.length ? <div style={{ overflowX: 'auto' }}><table className="stack-table" style={{ width: '100%', borderCollapse: 'collapse' }}><thead><tr><th align="left">Referrer</th><th align="left">New customer</th><th align="left">Account IDs</th><th align="left">Status</th><th align="left">Added</th></tr></thead><tbody>{referrals.map((r) => <tr key={r.referral_id}><td data-label="Referrer" style={{ padding: 9 }}>{r.referrer_name}</td><td data-label="New customer">{r.referred_name}</td><td data-label="Account IDs" data-place="third">{r.referrer_user_id} → {r.referred_user_id}</td><td data-label="Status" data-place="third">{r.status} · {r.rewards_issued} reward(s)</td><td data-label="Added" data-place="third">{new Date(r.created_at).toLocaleDateString()}</td></tr>)}</tbody></table></div> : <p>No referrals recorded yet.</p>}
            </section>
        </>}
    </main>;
}

export default function ReferralCenterPage() {
    return <AppShell title="Referrals"><ReferralCenter /></AppShell>;
}
