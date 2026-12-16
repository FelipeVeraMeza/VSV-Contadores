// src/components/crm/ui/CrmUI.jsx
import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Eye, EyeOff, Copy } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';

export const StatCard = ({ icon: Icon, label, value, color, onClick, active }) => (
  <motion.div whileHover={{ scale: 1.02 }} onClick={onClick} className={`p-4 md:p-5 rounded-[2rem] border transition-all cursor-pointer group relative overflow-hidden ${active ? 'bg-emerald-50 border-[#199b4d]/40 shadow-md' : 'bg-white border-[#efe8dd] shadow-sm hover:shadow-md'}`}>
    <div className={`absolute top-0 right-0 p-4 opacity-15 ${color}`}><Icon size={40} /></div>
    <div className="flex flex-col relative z-10">
      <div className={`p-2 rounded-xl w-fit mb-2 md:mb-3 bg-slate-50 ${color}`}><Icon size={20} /></div>
      <p className="text-[9px] md:text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1">{label}</p>
      <p className="text-xl md:text-2xl font-black text-[#1a1c1e] tracking-tight">{value}</p>
    </div>
  </motion.div>
);

// Filtro rápido de la lista de clientes (16-12-2026). Sin ícono de color por
// filtro: eran cinco colores distintos en una fila y ninguno significaba nada
// que el texto no dijera. Queda un punto solo en los que avisan de un problema
// (`punto`: 'error' | 'aviso'), y el activo se marca en gris oscuro, igual que
// los períodos del Panel comercial.
const PUNTO = { error: 'bg-red-500', aviso: 'bg-amber-500' };
export const FilterChip = ({ label, value, punto, onClick, active }) => (
  <button
    onClick={onClick}
    aria-pressed={active}
    className={`flex items-center gap-2 h-8 px-3 rounded-lg border text-[12.5px] font-medium transition-colors whitespace-nowrap ${
      active
        ? 'bg-slate-800 border-slate-800 text-white'
        : 'bg-white border-[#e8e2d6] text-slate-600 hover:text-slate-900 hover:border-slate-300'
    }`}
  >
    {punto && <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${PUNTO[punto]}`} />}
    <span>{label}</span>
    <span className={`tabular-nums ${active ? 'text-white/70' : 'text-slate-400'}`}>{value}</span>
  </button>
);

// Campos de la ficha (16-12-2026): la etiqueta pasa de 9 px en negrita negra a
// 11 px normal, y el valor de negrita a peso medio. Con todo en negrita nada
// resaltaba, y 9 px no se lee en un notebook (la letra base ahí ya es 13 px).
const ETIQUETA = 'text-[11px] font-medium text-slate-500';
const CAMPO = 'bg-white border border-[#e5ddd0] rounded-lg px-2.5 py-2 text-[13px] text-slate-900 outline-none focus:border-[#199b4d] focus:ring-2 focus:ring-[#199b4d]/15 transition-colors w-full';
const VACIO = <span className="text-slate-400 text-[12px]">Sin dato</span>;

export const EditableField = ({ label, name, value, isEditing, onChange, isMono = false, list, placeholder }) => (
  <div className="flex flex-col gap-1 w-full min-w-0">
    <span className={ETIQUETA}>{label}</span>
    {isEditing ? (
      <input type="text" name={name} value={value || ''} onChange={onChange} list={list} placeholder={placeholder} className={CAMPO} />
    ) : (
      <div className={`text-[13px] font-medium text-slate-800 truncate ${isMono ? 'tabular-nums' : ''}`}>{value || VACIO}</div>
    )}
  </div>
);

export const SelectField = ({ label, name, value, isEditing, onChange, options = [], badgeClass = '' }) => (
  <div className="flex flex-col gap-1 w-full min-w-0">
    <span className={ETIQUETA}>{label}</span>
    {isEditing ? (
      <select name={name} value={value || ''} onChange={onChange} className={`${CAMPO} cursor-pointer`}>
        {options.map(opt => {
          const val = typeof opt === 'string' ? opt : opt.value;
          const lbl = typeof opt === 'string' ? opt : opt.label;
          return <option key={val} value={val}>{lbl}</option>;
        })}
      </select>
    ) : (
      <div className={`text-[13px] font-medium w-fit ${badgeClass || 'text-slate-800'}`}>
        {value || VACIO}
      </div>
    )}
  </div>
);

export const SecureField = ({ label, name, value, isEditing, onChange }) => {
    const [show, setShow] = useState(false);

    const handleCopy = (e) => {
        e.preventDefault();
        navigator.clipboard.writeText(value);
        toast({ title: "Copiado", description: "Clave copiada al portapapeles", duration: 1500 });
    };

    return (
      <div className="flex flex-col gap-1 w-full relative min-w-0">
        <span className={ETIQUETA}>{label}</span>
        {isEditing ? (
          <input type={show ? "text" : "password"} name={name} value={value || ''} onChange={onChange} className={`${CAMPO} pr-8 font-mono`} />
        ) : (
          <div className="flex items-center justify-between bg-[#faf8f4] border border-[#efe8dd] rounded-lg px-2.5 py-1.5">
            <span className="text-[13px] font-medium text-slate-700 font-mono tracking-wider select-none">
                {show ? value : '••••••••'}
            </span>
            <div className="flex gap-1">
                <button type="button" onClick={() => setShow(!show)} className="p-1 text-slate-400 hover:text-slate-700 transition-colors">
                    {show ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
                <button type="button" onClick={handleCopy} className="p-1 text-[#199b4d] hover:text-[#147a3d] transition-colors">
                    <Copy size={14} />
                </button>
            </div>
          </div>
        )}
      </div>
    );
};
