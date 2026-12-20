import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Layers,
  Receipt,
  Search,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import {
  queryGlobalSearch,
  type GlobalSearchDomain,
  type GlobalSearchResult,
} from '../engine/globalSearch';

interface GlobalSearchModalProps {
  open: boolean;
  onClose: () => void;
  onSelectResult: (result: GlobalSearchResult) => void;
}

const DOMAIN_ICON: Record<GlobalSearchDomain, React.ComponentType<{ className?: string }>> = {
  Élève: Users,
  Groupe: Layers,
  Prospect: UserPlus,
  Paiement: Wallet,
  Échéance: Receipt,
  Dépense: Receipt,
  'Autre recette': Wallet,
};

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  open,
  onClose,
  onSelectResult,
}) => {
  const { students, groups, prospects, payments, invoices, expenses, otherRevenues } =
    useCapSavoir();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(0);
    const id = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 30);
    return () => window.clearTimeout(id);
  }, [open]);

  const results = useMemo(() => {
    if (!query.trim()) return [];
    return queryGlobalSearch({
      query,
      students,
      groups,
      prospects,
      payments,
      invoices,
      expenses,
      otherRevenues,
      maxPerDomain: 5,
      maxTotal: 25,
    });
  }, [query, students, groups, prospects, payments, invoices, expenses, otherRevenues]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  const handleChoose = (res: GlobalSearchResult) => {
    onSelectResult(res);
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (results.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + results.length) % results.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = results[activeIndex];
      if (target) handleChoose(target);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-start justify-center bg-[#202A55]/45 backdrop-blur-xs p-3 sm:pt-16"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Recherche globale"
    >
      <div
        className="w-full max-w-2xl bg-white border border-[#DFE0E1] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[82vh]"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        {/* Search Input Header */}
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[#DFE0E1]">
          <Search className="w-4 h-4 text-[#525B76] shrink-0" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Rechercher un élève, reçu, échéance, groupe, prospect ou dépense..."
            className="flex-1 min-h-[44px] bg-transparent text-sm text-[#202A55] placeholder:text-[#525B76]/70 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer la recherche"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-[#525B76] hover:bg-[#F5F6F9] hover:text-[#202A55] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Results Body */}
        <div className="overflow-y-auto flex-1 divide-y divide-[#DFE0E1]/70">
          {!query.trim() ? (
            <div className="p-6 text-center space-y-2">
              <p className="text-sm font-semibold text-[#202A55]">
                Accès rapide multi-domaines
              </p>
              <p className="text-xs text-[#525B76]">
                Tapez un nom d’élève, matricule, numéro de reçu (`REC-...`), échéance (`ECH-...`),
                groupe (`G1`), téléphone parent ou référence Wave / OM.
              </p>
            </div>
          ) : results.length === 0 ? (
            <div className="p-6 text-center space-y-1">
              <p className="text-sm font-semibold text-[#202A55]">
                Aucun résultat pour « {query.trim()} »
              </p>
              <p className="text-xs text-[#525B76]">
                Vérifiez l’orthographe ou essayez un terme plus court.
              </p>
            </div>
          ) : (
            results.map((res, idx) => {
              const Icon = DOMAIN_ICON[res.domain];
              const isActive = idx === activeIndex;
              return (
                <button
                  key={res.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => handleChoose(res)}
                  className={`w-full text-left px-4 py-3 min-h-[52px] flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                    isActive ? 'bg-[#F0F4FD]' : 'hover:bg-[#F5F6F9]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                        isActive ? 'bg-[#202A55] text-white' : 'bg-[#F0F4FD] text-[#063199]'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[11px] font-bold text-[#B84A00]">
                          {res.domain}
                        </span>
                        <span className="text-sm font-bold text-[#202A55] truncate">
                          {res.title}
                        </span>
                        {res.badgeText && (
                          <span className="text-[11px] font-semibold text-[#525B76] tabular-nums">
                            · {res.badgeText}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#525B76] truncate tabular-nums mt-0.5">
                        {res.subtitle}
                      </p>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-[#525B76] shrink-0" />
                </button>
              );
            })
          )}
        </div>

        {/* Footer Shortcut Legend */}
        <div className="px-4 py-2.5 bg-[#F5F6F9] border-t border-[#DFE0E1] flex items-center justify-between text-[11px] text-[#525B76] tabular-nums">
          <span>
            {query.trim()
              ? `${results.length} résultat(s)`
              : '7 domaines indexés : Élèves · Paiements · Échéances · Groupes · Prospects · Dépenses · Recettes'}
          </span>
          <span className="hidden sm:inline">↑↓ Naviguer · Entrée Ouvrir · Échap Fermer</span>
        </div>
      </div>
    </div>
  );
};
