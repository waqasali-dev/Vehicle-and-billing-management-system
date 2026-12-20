import React from 'react';

const WAYS = [['Cash', 'Cash (from the box)'], ['Bank transfer', 'Bank transfer'], ['Card', 'Card'], ['Cheque', 'Cheque']];

// How a supplier was paid. Choosing a way also writes the entry on the Expenses
// page, so nobody has to type the purchase twice.
export default function SupplierPayment({ value, supplier, onChange, editing, owned }) {
    return <>
        <label>How did you pay?<select value={value} onChange={(e) => onChange({ paid_with: e.target.value })}>
            <option value="">{editing ? 'No change' : 'Not paid yet, or already in Expenses'}</option>
            {WAYS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            {owned && <option value="owned">I already had this stock</option>}</select></label>
        {supplier !== undefined && !editing && <label>Bought from<input value={supplier} maxLength={150} placeholder="Shop or person" onChange={(e) => onChange({ supplier_name: e.target.value })} /></label>}
    </>;
}
