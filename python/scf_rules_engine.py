#!/usr/bin/env python3
"""
ComptaDZ - Algerian SCF & DGI Fiscal Rules Engine
Validates journal entries against the Système Comptable Financier (SCF)
and Algerian tax legislation (DGI / LF 2024-2026), and computes Liasse Fiscale aggregates.
"""

import json
import re
import sys
from datetime import datetime, timezone
from typing import Any, Dict, List


VALID_SCF_CLASSES = {"1", "2", "3", "4", "5", "6", "7"}

SCF_CLASS_NAMES = {
    "1": "Capitaux",
    "2": "Immobilisations",
    "3": "Stocks et en-cours",
    "4": "Tiers",
    "5": "Financiers",
    "6": "Charges",
    "7": "Produits",
}


def safe_float(val: Any) -> float:
    try:
        return float(val or 0.0)
    except (TypeError, ValueError):
        return 0.0


def validate_entry(entry: Dict[str, Any], fiscal_year: int = 2024) -> Dict[str, Any]:
    errors: List[Dict[str, str]] = []
    warnings: List[Dict[str, str]] = []
    passed_checks: List[str] = []

    lines = entry.get("lines") or []
    entry_date = str(entry.get("date") or "")
    description = str(entry.get("description") or "")
    metadata = entry.get("documentMetadata") or {}

    if len(lines) < 2:
        errors.append({
            "code": "SCF_MIN_LINES",
            "message": "Une écriture comptable doit comporter au moins 2 lignes (partie double).",
            "field": "lines",
        })

    total_debit = round(sum(safe_float(l.get("debit")) for l in lines), 2)
    total_credit = round(sum(safe_float(l.get("credit")) for l in lines), 2)
    diff = round(abs(total_debit - total_credit), 2)

    is_negative_storno = str(entry.get("correctionType") or "") == "negative_storno"

    if diff >= 0.01:
        errors.append({
            "code": "SCF_UNBALANCED",
            "message": f"Déséquilibre Débit/Crédit de {diff:,.2f} DZD (Débit: {total_debit:,.2f}, Crédit: {total_credit:,.2f}).",
            "field": "balance",
        })
    else:
        if total_debit > 0:
            passed_checks.append("Équilibre partie double respecté (Débit = Crédit)")
        elif is_negative_storno and total_debit < 0:
            passed_checks.append("Équilibre partie double respecté (Annulation par montant négatif / Storno)")

    if total_debit == 0 and total_credit == 0:
        errors.append({
            "code": "SCF_ZERO_AMOUNT",
            "message": "Le montant total de l'écriture ne peut pas être nul.",
            "field": "amount",
        })

    # Validate date format
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", entry_date):
        warnings.append({
            "code": "SCF_DATE_FORMAT",
            "message": "Format de date recommandé : AAAA-MM-JJ.",
            "field": "date",
        })
    else:
        entry_year = int(entry_date[:4])
        if entry_year != fiscal_year:
            warnings.append({
                "code": "SCF_FISCAL_YEAR_MISMATCH",
                "message": f"La date ({entry_date}) sort de l'exercice fiscal actif ({fiscal_year}).",
                "field": "date",
            })

    # Inspect individual lines
    has_cash = False
    cash_outflow = 0.0
    cash_inflow = 0.0
    tva_deductible = 0.0
    tva_collectee = 0.0
    base_charges_ht = 0.0
    base_produits_ht = 0.0
    has_timbre = False
    has_tap = False
    has_tiers_40_41 = False

    for idx, line in enumerate(lines):
        code = re.sub(r"\s+", "", str(line.get("accountCode") or ""))
        name = str(line.get("accountName") or "")
        debit = safe_float(line.get("debit"))
        credit = safe_float(line.get("credit"))

        if not code:
            errors.append({
                "code": "SCF_MISSING_ACCOUNT",
                "message": f"Ligne {idx + 1} : Code compte SCF manquant.",
                "field": f"line_{idx}",
            })
            continue

        if not re.match(r"^[1-7]\d{0,5}$", code):
            errors.append({
                "code": "SCF_INVALID_CODE",
                "message": f"Compte '{code}' non conforme au Plan Comptable SCF (classes 1 à 7, max 6 chiffres).",
                "field": f"line_{idx}",
            })
            continue

        if (debit < 0 or credit < 0) and not is_negative_storno:
            errors.append({
                "code": "SCF_NEGATIVE_LINE",
                "message": f"Compte {code} : Les montants négatifs sont interdits en comptabilité SCF (sauf storno négatif de correction).",
                "field": f"line_{idx}",
            })

        if debit > 0 and credit > 0:
            warnings.append({
                "code": "SCF_BOTH_SIDES",
                "message": f"Compte {code} : Évitez de saisir simultanément un Débit et un Crédit sur une même ligne.",
                "field": f"line_{idx}",
            })

        # Cash (53)
        if code.startswith("53"):
            has_cash = True
            cash_inflow += debit
            cash_outflow += credit

        # TVA (445)
        if code.startswith("4456") or (code.startswith("445") and debit > 0 and not code.startswith("4457")):
            tva_deductible += debit
        if code.startswith("4457") or (code.startswith("445") and credit > 0 and not code.startswith("4456")):
            tva_collectee += credit

        # Charges (6) & Produits (7)
        if code.startswith("60") or code.startswith("61") or code.startswith("62"):
            base_charges_ht += debit
        if code.startswith("70") or code.startswith("71") or code.startswith("72"):
            base_produits_ht += credit

        # Timbre fiscal (645 or description mention)
        if code.startswith("645") or "timbre" in name.lower():
            has_timbre = True

        # TAP (642) abolished from 2024 (LF 2024)
        if code.startswith("642") or "tap" in name.lower().split():
            has_tap = True

        # Tiers
        if code.startswith("40") or code.startswith("41"):
            has_tiers_40_41 = True

        # Directional sanity checks
        if code.startswith("6") and credit > 0 and debit == 0 and "rabais" not in description.lower() and "avoir" not in description.lower() and "rrr" not in description.lower():
            warnings.append({
                "code": "SCF_CHARGE_CREDITED",
                "message": f"Compte de charge {code} crédité : vérifiez s'il s'agit d'un avoir ou d'une régularisation.",
                "field": f"line_{idx}",
            })

        if code.startswith("7") and debit > 0 and credit == 0 and "avoir" not in description.lower() and "rrr" not in description.lower():
            warnings.append({
                "code": "SCF_PRODUIT_DEBITED",
                "message": f"Compte de produit {code} débité : vérifiez s'il s'agit d'un avoir client.",
                "field": f"line_{idx}",
            })

    # DGI Tax Rule 1: TAP abolition (Loi de Finances 2024)
    check_year = fiscal_year
    if re.match(r"^\d{4}", entry_date):
        check_year = int(entry_date[:4])
    if has_tap and check_year >= 2024:
        errors.append({
            "code": "DGI_TAP_ABOLISHED",
            "message": "Règle DGI (LF 2024) : La TAP (compte 642) a été supprimée à compter du 1er janvier 2024.",
            "field": "tax",
        })

    # DGI Tax Rule 2: TVA Rate Validation (19% Normal / 9% Réduit)
    if tva_deductible > 0 and base_charges_ht > 0:
        implied_rate = round((tva_deductible / base_charges_ht) * 100, 2)
        if abs(implied_rate - 19.0) <= 0.6:
            passed_checks.append("TVA déductible conforme au taux normal (19%)")
        elif abs(implied_rate - 9.0) <= 0.6:
            passed_checks.append("TVA déductible conforme au taux réduit (9%)")
        else:
            warnings.append({
                "code": "DGI_TVA_RATE_MISMATCH",
                "message": f"Taux de TVA déductible détecté ({implied_rate:.2f}%) différent des taux légaux algériens (19% ou 9%). Vérifiez le prorata ou les montants exonérés.",
                "field": "tax",
            })

    if tva_collectee > 0 and base_produits_ht > 0:
        implied_rate = round((tva_collectee / base_produits_ht) * 100, 2)
        if abs(implied_rate - 19.0) <= 0.6:
            passed_checks.append("TVA collectée conforme au taux normal (19%)")
        elif abs(implied_rate - 9.0) <= 0.6:
            passed_checks.append("TVA collectée conforme au taux réduit (9%)")
        else:
            warnings.append({
                "code": "DGI_TVA_RATE_MISMATCH",
                "message": f"Taux de TVA collectée détecté ({implied_rate:.2f}%) différent des taux légaux (19% ou 9%).",
                "field": "tax",
            })

    # DGI Tax Rule 3: Cash Ceiling (Plafond paiement espèces 1 000 000 DZD) & Timbre Fiscal
    max_cash = max(cash_outflow, cash_inflow)
    if has_cash:
        if max_cash > 1_000_000:
            errors.append({
                "code": "DGI_CASH_CEILING",
                "message": f"Règle DGI : Paiement en espèces de {max_cash:,.2f} DZD dépasse le seuil légal de 1 000 000 DZD (paiement scriptural obligatoire pour déductibilité).",
                "field": "tax",
            })
        elif max_cash >= 500 and not has_timbre and "timbre" not in description.lower():
            warnings.append({
                "code": "DGI_TIMBRE_CHECK",
                "message": "Règlement en espèces (compte 53) détecté : vérifiez l'application du Droit de Timbre fiscal (Art. 258 Code du Timbre).",
                "field": "tax",
            })

    # DGI Rule 4: NIF validation if provided in metadata
    nif = re.sub(r"\s+", "", str(metadata.get("nif") or ""))
    if nif:
        if not re.match(r"^\d{15}(\d{5})?$", nif):
            warnings.append({
                "code": "DGI_NIF_FORMAT",
                "message": f"NIF détecté '{nif}' : le NIF algérien standard comporte 15 chiffres (ou 20 avec extension).",
                "field": "metadata",
            })
        else:
            passed_checks.append(f"NIF algérien valide ({nif})")
    elif has_tiers_40_41 and total_debit >= 100_000:
        warnings.append({
            "code": "DGI_MISSING_NIF",
            "message": "Opération >= 100 000 DZD avec un Tiers (40/41) : renseignez le NIF pour la conformité État 104 / TVA déductible.",
            "field": "metadata",
        })

    # SCF Rule 5: Account 47 (Comptes transitoires ou d'attente) & Payment Tracking
    has_suspense_47 = any(re.sub(r"\s+", "", str(l.get("accountCode") or "")).startswith("47") for l in lines)
    if has_suspense_47 and str(entry.get("suspenseStatus") or "") != "regularized_47":
        warnings.append({
            "code": "SCF_SUSPENSE_47",
            "message": "Mouvement enregistré en compte d'attente 47 : veuillez scanner et vérifier la pièce justificative (facture/reçu) pour régulariser vers le compte définitif.",
            "field": "lines",
        })

    pay_method = str(entry.get("paymentMethod") or metadata.get("paymentMethod") or "").strip()
    pay_ref = str(entry.get("paymentReference") or metadata.get("paymentReference") or "").strip()
    if pay_method or pay_ref:
        ref_txt = f" · Réf. {pay_ref}" if pay_ref else ""
        passed_checks.append(f"Moyen de paiement tracé ({pay_method or 'Détecté'}{ref_txt})")

    # SCF Rule 5: Account 47 (Comptes transitoires ou d'attente) & Payment Tracking
    has_suspense_47 = any(re.sub(r"\s+", "", str(l.get("accountCode") or "")).startswith("47") for l in lines)
    if has_suspense_47 and str(entry.get("suspenseStatus") or "") != "regularized_47":
        warnings.append({
            "code": "SCF_SUSPENSE_47",
            "message": "Mouvement enregistré en compte d'attente 47 : veuillez scanner et vérifier la pièce justificative (facture/reçu) pour régulariser vers le compte définitif.",
            "field": "lines",
        })

    pay_method = str(entry.get("paymentMethod") or metadata.get("paymentMethod") or "").strip()
    pay_ref = str(entry.get("paymentReference") or metadata.get("paymentReference") or "").strip()
    if pay_method or pay_ref:
        ref_txt = f" · Réf. {pay_ref}" if pay_ref else ""
        passed_checks.append(f"Moyen de paiement tracé ({pay_method or 'Détecté'}{ref_txt})")

    if not errors:
        passed_checks.append("Structure SCF valide (Classes 1–7)")

    return {
        "valid": len(errors) == 0,
        "engine": "Python SCF/DGI Rules Engine",
        "errors": errors,
        "warnings": warnings,
        "passedChecks": passed_checks,
        "summary": {
            "totalDebit": total_debit,
            "totalCredit": total_credit,
            "tvaDeductible": round(tva_deductible, 2),
            "tvaCollectee": round(tva_collectee, 2),
            "cashAmount": round(max_cash, 2),
        },
    }


def compute_account_balances(entries: List[Dict[str, Any]]) -> Dict[str, Dict[str, float]]:
    balances: Dict[str, Dict[str, float]] = {}
    for entry in entries:
        for line in entry.get("lines") or []:
            code = re.sub(r"\s+", "", str(line.get("accountCode") or ""))
            if not code:
                continue
            if code not in balances:
                balances[code] = {"debit": 0.0, "credit": 0.0}
            balances[code]["debit"] += safe_float(line.get("debit"))
            balances[code]["credit"] += safe_float(line.get("credit"))
    return balances


def sum_prefix(balances: Dict[str, Dict[str, float]], prefixes: List[str], mode: str = "net_debit") -> float:
    total = 0.0
    for code, bal in balances.items():
        if any(code.startswith(p) for p in prefixes):
            if mode == "net_debit":
                total += bal["debit"] - bal["credit"]
            elif mode == "net_credit":
                total += bal["credit"] - bal["debit"]
            elif mode == "debit":
                total += bal["debit"]
            elif mode == "credit":
                total += bal["credit"]
    return round(total, 2)


def compute_liasse(entries: List[Dict[str, Any]]) -> Dict[str, Any]:
    balances = compute_account_balances(entries)

    # Gross fixed assets & accumulated depreciation / impairment
    immo_incorp_brut = max(0.0, sum_prefix(balances, ["20"], "net_debit"))
    amort_incorp = max(0.0, sum_prefix(balances, ["280"], "net_credit"))
    pv_incorp = max(0.0, sum_prefix(balances, ["290"], "net_credit"))

    immo_corp_brut = max(0.0, sum_prefix(balances, ["21", "22", "23"], "net_debit"))
    amort_corp = max(0.0, sum_prefix(balances, ["281", "282"], "net_credit"))
    pv_corp = max(0.0, sum_prefix(balances, ["291", "292", "293"], "net_credit"))

    immo_fin_brut = max(0.0, sum_prefix(balances, ["26", "27"], "net_debit"))
    pv_fin = max(0.0, sum_prefix(balances, ["296", "297"], "net_credit"))

    stocks_brut = max(0.0, sum_prefix(balances, ["30", "31", "32", "33", "34", "35", "37", "38"], "net_debit"))
    pv_stocks = max(0.0, sum_prefix(balances, ["39"], "net_credit"))

    creances_clients = max(0.0, sum_prefix(balances, ["411", "413", "416", "417", "418"], "net_debit"))
    pv_clients = max(0.0, sum_prefix(balances, ["491"], "net_credit"))
    creances_fournisseurs_deb = max(0.0, sum_prefix(balances, ["409"], "net_debit"))
    creances_etat = max(0.0, sum_prefix(balances, ["441", "4456", "4458", "442"], "net_debit"))
    autres_creances_tiers = max(0.0, sum_prefix(balances, ["425", "45", "462", "465", "467", "486"], "net_debit"))
    pv_autres_tiers = max(0.0, sum_prefix(balances, ["495", "496", "498"], "net_credit"))

    treso_active_brut = max(0.0, sum_prefix(balances, ["50", "511", "512", "515", "517", "518", "52", "53", "54", "58"], "net_debit"))
    pv_fin_courant = max(0.0, sum_prefix(balances, ["59"], "net_credit"))

    # Bilan Actif (net values)
    aa = round(max(0.0, immo_incorp_brut - amort_incorp - pv_incorp), 2)
    ab = round(max(0.0, immo_corp_brut - amort_corp - pv_corp), 2)
    ac = round(max(0.0, immo_fin_brut - pv_fin), 2)
    ad = round(max(0.0, stocks_brut - pv_stocks), 2)
    ae = round(max(0.0, (creances_clients - pv_clients) + creances_fournisseurs_deb + creances_etat + autres_creances_tiers - pv_autres_tiers), 2)
    af = round(max(0.0, treso_active_brut - pv_fin_courant), 2)
    total_actif = round(aa + ab + ac + ad + ae + af, 2)

    # TCR (Compte de Résultat)
    ca_ventes = round(sum_prefix(balances, ["70"], "net_credit"), 2)
    prod_stockee = round(sum_prefix(balances, ["72"], "net_credit"), 2)
    prod_immob = round(sum_prefix(balances, ["73"], "net_credit"), 2)
    subv_expl = round(sum_prefix(balances, ["74"], "net_credit"), 2)
    ra = round(sum_prefix(balances, ["70", "71", "72", "73", "74"], "net_credit"), 2)
    rb = round(sum_prefix(balances, ["60"], "net_debit"), 2)
    rc = round(sum_prefix(balances, ["61", "62"], "net_debit"), 2)
    va = round(ra - rb - rc, 2)
    rd = round(sum_prefix(balances, ["63"], "net_debit"), 2)
    re_tax = round(sum_prefix(balances, ["64"], "net_debit"), 2)
    ebe = round(va - rd - re_tax, 2)
    autres_prod_op = round(sum_prefix(balances, ["75"], "net_credit"), 2)
    prod_fin = round(sum_prefix(balances, ["76"], "net_credit"), 2)
    reprises_pv = round(sum_prefix(balances, ["78", "79"], "net_credit"), 2)
    prod_extra = round(sum_prefix(balances, ["77"], "net_credit"), 2)
    autres_chg_op = round(sum_prefix(balances, ["65"], "net_debit"), 2)
    chg_fin = round(sum_prefix(balances, ["66"], "net_debit"), 2)
    dotations_amort = round(sum_prefix(balances, ["68"], "net_debit"), 2)
    chg_extra = round(sum_prefix(balances, ["67"], "net_debit"), 2)
    ibs_cpt = round(sum_prefix(balances, ["69"], "net_debit"), 2)
    other_prod = round(autres_prod_op + prod_fin + reprises_pv + prod_extra, 2)
    other_chg = round(autres_chg_op + chg_fin + dotations_amort + chg_extra + ibs_cpt, 2)
    resultat_net = round(ebe + other_prod - other_chg, 2)

    # Bilan Passif
    ba = round(sum_prefix(balances, ["101", "103", "108"], "net_credit"), 2)
    bb = round(sum_prefix(balances, ["104", "105", "106", "107", "11"], "net_credit"), 2)
    bc = resultat_net
    bd = round(max(0.0, sum_prefix(balances, ["13", "15", "16", "17"], "net_credit")), 2)
    be = round(max(0.0, sum_prefix(balances, ["401", "403", "404", "405", "408"], "net_credit")), 2)
    bf = round(max(0.0, sum_prefix(balances, ["419", "421", "422", "428", "43", "442", "444", "4457", "447", "455", "457", "464", "467", "487", "519"], "net_credit")), 2)
    total_passif = round(ba + bb + bc + bd + be + bf, 2)

    # G50 Mensuel
    tva_collectee = round(sum_prefix(balances, ["4457"], "credit"), 2)
    tva_deductible = round(sum_prefix(balances, ["4456"], "debit"), 2)
    tva_a_payer = round(max(0.0, tva_collectee - tva_deductible), 2)
    precompte_tva = round(max(0.0, tva_deductible - tva_collectee), 2)
    irg_salaires = round(sum_prefix(balances, ["442"], "credit"), 2)
    ibs_acomptes = round(sum_prefix(balances, ["444"], "debit"), 2)
    timbre_fiscal = round(sum_prefix(balances, ["645"], "debit"), 2)
    g50_total = round(tva_a_payer + irg_salaires + timbre_fiscal, 2)

    # TFT
    flux_exploitation = round(ebe + dotations_amort - (ae - be), 2)
    flux_investissement = round(-(immo_incorp_brut + immo_corp_brut + immo_fin_brut), 2)
    flux_financement = round(ba + bd, 2)
    variation_tresorerie = round(flux_exploitation + flux_investissement + flux_financement, 2)

    # Tableau 06 : Immobilisations (Acquisitions / Cessions / Soldes)
    t6_rows = [
        {"ref": "I1", "label": "Immobilisations incorporelles (Logiciels, brevets, goodwill)", "code": "20", "amount": round(immo_incorp_brut, 2)},
        {"ref": "I2", "label": "Terrains & aménagements", "code": "211/212", "amount": round(max(0.0, sum_prefix(balances, ["211", "212"], "net_debit")), 2)},
        {"ref": "I3", "label": "Constructions & installations techniques", "code": "213/215", "amount": round(max(0.0, sum_prefix(balances, ["213", "215"], "net_debit")), 2)},
        {"ref": "I4", "label": "Autres immobilisations corporelles (Matériel, transport, IT)", "code": "218", "amount": round(max(0.0, sum_prefix(balances, ["218"], "net_debit")), 2)},
        {"ref": "I5", "label": "Immobilisations en concession & en cours", "code": "22/23", "amount": round(max(0.0, sum_prefix(balances, ["22", "23"], "net_debit")), 2)},
        {"ref": "I6", "label": "Participations & immobilisations financières", "code": "26/27", "amount": round(immo_fin_brut, 2)},
        {"ref": "IT", "label": "TOTAL VALEUR BRUTE DES IMMOBILISATIONS", "code": "20-27", "isTotal": True, "amount": round(immo_incorp_brut + immo_corp_brut + immo_fin_brut, 2)},
    ]

    # Tableau 07 : Amortissements
    t7_rows = [
        {"ref": "AM1", "label": "Amortissements des immobilisations incorporelles", "code": "280", "amount": round(amort_incorp, 2)},
        {"ref": "AM2", "label": "Amortissements des immobilisations corporelles", "code": "281", "amount": round(max(0.0, sum_prefix(balances, ["281"], "net_credit")), 2)},
        {"ref": "AM3", "label": "Amortissements des biens mis en concession", "code": "282", "amount": round(max(0.0, sum_prefix(balances, ["282"], "net_credit")), 2)},
        {"ref": "AM4", "label": "Dotations aux amortissements de l'exercice", "code": "681/682", "amount": round(max(0.0, sum_prefix(balances, ["681", "682"], "debit")), 2)},
        {"ref": "AMT", "label": "TOTAL DES AMORTISSEMENTS CUMULÉS", "code": "28", "isTotal": True, "amount": round(amort_incorp + amort_corp, 2)},
    ]

    # Tableau 08 : Pertes de Valeur & Provisions
    total_pv_prov = round(pv_incorp + pv_corp + pv_fin + pv_stocks + pv_clients + pv_autres_tiers + pv_fin_courant, 2)
    t8_rows = [
        {"ref": "PV1", "label": "Pertes de valeur sur immobilisations", "code": "29", "amount": round(pv_incorp + pv_corp + pv_fin, 2)},
        {"ref": "PV2", "label": "Pertes de valeur sur stocks et en-cours", "code": "39", "amount": round(pv_stocks, 2)},
        {"ref": "PV3", "label": "Pertes de valeur sur comptes clients & tiers", "code": "49", "amount": round(pv_clients + pv_autres_tiers, 2)},
        {"ref": "PV4", "label": "Pertes de valeur sur actifs financiers courants", "code": "59", "amount": round(pv_fin_courant, 2)},
        {"ref": "PV5", "label": "Dotations aux provisions de l'exercice", "code": "685/686", "amount": round(max(0.0, sum_prefix(balances, ["685", "686"], "debit")), 2)},
        {"ref": "PV6", "label": "Reprises sur pertes de valeur et provisions", "code": "78", "amount": round(max(0.0, sum_prefix(balances, ["78"], "credit")), 2)},
        {"ref": "PVT", "label": "TOTAL PERTES DE VALEUR BILAN", "code": "29/39/49/59", "isTotal": True, "amount": total_pv_prov},
    ]

    # Tableau 09 : Relevé des Créances
    total_creances = round(creances_clients + creances_fournisseurs_deb + creances_etat + autres_creances_tiers, 2)
    t9_rows = [
        {"ref": "CR1", "label": "Créances clients ordinaires & effets à recevoir", "code": "411/413/418", "amount": round(max(0.0, sum_prefix(balances, ["411", "413", "417", "418"], "net_debit")), 2)},
        {"ref": "CR2", "label": "Clients douteux et litigieux", "code": "416", "amount": round(max(0.0, sum_prefix(balances, ["416"], "net_debit")), 2)},
        {"ref": "CR3", "label": "Fournisseurs débiteurs (avances & acomptes versés)", "code": "409", "amount": round(creances_fournisseurs_deb, 2)},
        {"ref": "CR4", "label": "État – Précompte TVA & taxes récupérables", "code": "4456/4458/441", "amount": round(creances_etat, 2)},
        {"ref": "CR5", "label": "Personnel, associés, débiteurs divers & charges constatées d'avance", "code": "425/45/46/486", "amount": round(autres_creances_tiers, 2)},
        {"ref": "CRT", "label": "TOTAL DES CRÉANCES BRUTES", "code": "409-486", "isTotal": True, "amount": total_creances},
    ]

    # Tableau 10 : Relevé des Dettes
    dettes_fin = round(max(0.0, sum_prefix(balances, ["16", "17", "519"], "net_credit")), 2)
    dettes_fourn = be
    dettes_soc = round(max(0.0, sum_prefix(balances, ["421", "422", "428", "43"], "net_credit")), 2)
    dettes_fisc = round(max(0.0, sum_prefix(balances, ["442", "444", "4457", "447"], "net_credit")), 2)
    autres_dettes = round(max(0.0, sum_prefix(balances, ["419", "455", "457", "464", "467", "487"], "net_credit")), 2)
    total_dettes = round(dettes_fin + dettes_fourn + dettes_soc + dettes_fisc + autres_dettes, 2)
    t10_rows = [
        {"ref": "DT1", "label": "Emprunts, dettes financières & concours bancaires", "code": "16/17/519", "amount": dettes_fin},
        {"ref": "DT2", "label": "Dettes fournisseurs d'exploitation & d'immobilisations", "code": "401/403/404/408", "amount": dettes_fourn},
        {"ref": "DT3", "label": "Dettes envers le personnel et organismes sociaux (CNAS)", "code": "42/43", "amount": dettes_soc},
        {"ref": "DT4", "label": "Dettes fiscales (TVA collectée, IRG, IBS, autres impôts)", "code": "442/444/4457/447", "amount": dettes_fisc},
        {"ref": "DT5", "label": "Clients créditeurs, associés & produits constatés d'avance", "code": "419/455/46/487", "amount": autres_dettes},
        {"ref": "DTT", "label": "TOTAL GÉNÉRAL DES DETTES", "code": "16-487", "isTotal": True, "amount": total_dettes},
    ]

    # Tableau 11 : Détail Fiscalité (ERA - Passage Résultat Comptable au Résultat Fiscal)
    amendes_penalites = round(sum_prefix(balances, ["656"], "debit"), 2)
    cash_over_limit = 0.0
    for entry in entries:
        entry_cash = sum(
            safe_float(l.get("credit")) + safe_float(l.get("debit"))
            for l in (entry.get("lines") or [])
            if re.sub(r"\s+", "", str(l.get("accountCode") or "")).startswith("53")
        ) / 2.0
        if entry_cash > 1_000_000:
            cash_over_limit += entry_cash
    reintegrations = round(amendes_penalites + ibs_cpt + cash_over_limit, 2)
    deductions = round(sum_prefix(balances, ["754", "761"], "credit"), 2)
    resultat_fiscal = round(resultat_net + reintegrations - deductions, 2)
    ibs_estime = round(max(0.0, resultat_fiscal) * 0.26, 2)
    t11_rows = [
        {"ref": "ERA1", "label": "Résultat net comptable (TCR)", "code": "12", "amount": resultat_net},
        {"ref": "ERA2", "label": "Réintégration : Amendes, pénalités et dons non déductibles", "code": "656", "amount": amendes_penalites},
        {"ref": "ERA3", "label": "Réintégration : Impôt sur les bénéfices comptabilisé", "code": "695/698", "amount": ibs_cpt},
        {"ref": "ERA4", "label": "Réintégration : Paiements en espèces > 1 000 000 DZD", "code": "DGI", "amount": round(cash_over_limit, 2)},
        {"ref": "ERA5", "label": "Déductions extra-comptables (dividendes perçus, quotes-parts)", "code": "754/761", "amount": deductions},
        {"ref": "ERA6", "label": "RÉSULTAT FISCAL IMPOSABLE ESTIMÉ", "code": "G02-N°9", "isTotal": True, "amount": resultat_fiscal},
        {"ref": "ERA7", "label": "IBS théorique estimé (taux droit commun 26% — 19% production)", "code": "444/695", "amount": ibs_estime},
    ]

    # Tableau 12 : Dividendes & Affectation des Résultats
    reserve_legale_dot = round(max(0.0, resultat_net * 0.05), 2) if resultat_net > 0 else 0.0
    dividendes_payables = round(max(0.0, sum_prefix(balances, ["457"], "net_credit")), 2)
    reserves_existantes = round(sum_prefix(balances, ["106"], "net_credit"), 2)
    report_nouveau = round(sum_prefix(balances, ["11"], "net_credit"), 2)
    solde_affecter = round(resultat_net + report_nouveau - reserve_legale_dot - dividendes_payables, 2)
    t12_rows = [
        {"ref": "AF1", "label": "Résultat net de l'exercice à affecter", "code": "12", "amount": resultat_net},
        {"ref": "AF2", "label": "Report à nouveau antérieur", "code": "11", "amount": report_nouveau},
        {"ref": "AF3", "label": "Réserves légales et statutaires existantes", "code": "106", "amount": reserves_existantes},
        {"ref": "AF4", "label": "Dotation obligatoire à la réserve légale (5% si bénéficiaire)", "code": "1061", "amount": reserve_legale_dot},
        {"ref": "AF5", "label": "Dividendes décidés / à payer aux associés", "code": "457", "amount": dividendes_payables},
        {"ref": "AFT", "label": "SOLDE REPORTABLE / RÉSERVES FACULTATIVES", "code": "11/1068", "isTotal": True, "amount": solde_affecter},
    ]

    # Tableau 13 : Effectifs & Masse Salariale
    salaires_bruts = round(sum_prefix(balances, ["631", "634"], "net_debit"), 2)
    cotis_patronales = round(sum_prefix(balances, ["635"], "net_debit"), 2)
    autres_chg_soc = round(sum_prefix(balances, ["637", "638"], "net_debit"), 2)
    taxes_salaires = round(sum_prefix(balances, ["641"], "net_debit"), 2)
    t13_rows = [
        {"ref": "MS1", "label": "Rémunérations brutes du personnel et de l'exploitant", "code": "631/634", "amount": salaires_bruts},
        {"ref": "MS2", "label": "Cotisations sociales part patronale (CNAS / CACOBATPH)", "code": "635", "amount": cotis_patronales},
        {"ref": "MS3", "label": "Autres charges sociales et œuvres sociales", "code": "637/638", "amount": autres_chg_soc},
        {"ref": "MS4", "label": "Impôts, taxes et versements assimilés sur rémunérations", "code": "641", "amount": taxes_salaires},
        {"ref": "MS5", "label": "Rémunérations nettes dues en fin d'exercice", "code": "421", "amount": round(max(0.0, sum_prefix(balances, ["421"], "net_credit")), 2)},
        {"ref": "MST", "label": "TOTAL MASSE SALARIALE & CHARGES SOCIALES", "code": "63+641", "isTotal": True, "amount": round(rd + taxes_salaires, 2)},
    ]

    # État 104 (Honoraires, Sous-traitance & Clients)
    honoraires = round(sum_prefix(balances, ["622"], "net_debit"), 2)
    sous_traitance = round(sum_prefix(balances, ["611"], "net_debit"), 2)
    loyers = round(sum_prefix(balances, ["613", "614"], "net_debit"), 2)
    redevances = round(sum_prefix(balances, ["651"], "net_debit"), 2)
    ventes_gros = round(sum_prefix(balances, ["700", "701", "704", "705", "706"], "net_credit"), 2)
    tiers_nif_total = 0.0
    for entry in entries:
        meta = entry.get("documentMetadata") or {}
        if meta.get("nif"):
            tiers_nif_total += safe_float(meta.get("htAmount")) or sum(
                safe_float(l.get("debit")) for l in (entry.get("lines") or [])
                if re.sub(r"\s+", "", str(l.get("accountCode") or ""))[:1] in ("6", "2")
            )
    t14_rows = [
        {"ref": "E104-1", "label": "Rémunérations d'intermédiaires, experts & honoraires", "code": "622", "amount": honoraires},
        {"ref": "E104-2", "label": "Sous-traitance générale déclarée", "code": "611", "amount": sous_traitance},
        {"ref": "E104-3", "label": "Locations & charges locatives", "code": "613/614", "amount": loyers},
        {"ref": "E104-4", "label": "Redevances concessions, brevets et licences", "code": "651", "amount": redevances},
        {"ref": "E104-5", "label": "Chiffre d'affaires clients (base État 104 clients)", "code": "70/411", "amount": ventes_gros},
        {"ref": "E104-6", "label": "Volume opérations identifiées avec NIF tiers valide", "code": "NIF", "amount": round(tiers_nif_total, 2)},
        {"ref": "E104-T", "label": "TOTAL CHARGES EXTERNES SOUMISES À ÉTAT 104", "code": "611/613/622/651", "isTotal": True, "amount": round(honoraires + sous_traitance + loyers + redevances, 2)},
    ]

    # Bilan Fiscal G09
    total_impots_verses = round(tva_a_payer + irg_salaires + ibs_acomptes + timbre_fiscal, 2)
    t15_rows = [
        {"ref": "G09-1", "label": "Total Actif Net (Bilan SCF)", "code": "AG", "amount": total_actif},
        {"ref": "G09-2", "label": "Capitaux Propres (dont résultat)", "code": "10-12", "amount": round(ba + bb + bc, 2)},
        {"ref": "G09-3", "label": "Total Passif Exigible (Dettes LMT & CT)", "code": "BD+BE+BF", "amount": round(bd + be + bf, 2)},
        {"ref": "G09-4", "label": "Chiffre d'Affaires Global HT", "code": "70", "amount": ca_ventes},
        {"ref": "G09-5", "label": "Résultat Fiscal Imposable (après retraitements)", "code": "ERA", "amount": resultat_fiscal},
        {"ref": "G09-6", "label": "IBS dû estimé (26%)", "code": "695", "amount": ibs_estime},
        {"ref": "G09-T", "label": "CUMUL IMPÔTS & TAXES LIQUIDÉS (TVA + IRG + IBS + Timbre)", "code": "DGI", "isTotal": True, "amount": total_impots_verses},
    ]

    # DAS (Déclaration Annuelle des Salaires - CNAS)
    cnas_retenues_passif = round(max(0.0, sum_prefix(balances, ["431"], "net_credit")), 2)
    part_salariale_est = round(salaires_bruts * 0.09, 2)
    t16_rows = [
        {"ref": "DAS1", "label": "Assiette brute annuelle des salaires soumis CNAS", "code": "631", "amount": salaires_bruts},
        {"ref": "DAS2", "label": "Cotisations CNAS part patronale (26%)", "code": "635", "amount": cotis_patronales},
        {"ref": "DAS3", "label": "Cotisations CNAS part salariale théorique (9%)", "code": "431", "amount": part_salariale_est},
        {"ref": "DAS4", "label": "Solde CNAS & organismes sociaux à payer au 31/12", "code": "431/432", "amount": round(max(0.0, sum_prefix(balances, ["43"], "net_credit")), 2)},
        {"ref": "DAS5", "label": "IRG retenu sur salaires (Barème DGI)", "code": "442", "amount": irg_salaires},
        {"ref": "DAST", "label": "TOTAL COÛT SALARIAL & COTISATIONS CNAS", "code": "631+635", "isTotal": True, "amount": round(salaires_bruts + cotis_patronales, 2)},
    ]

    tables = {
        "0": [
            {"ref": "AA", "label": "Immobilisations incorporelles (net)", "code": "20-280-290", "amount": aa},
            {"ref": "AB", "label": "Immobilisations corporelles & en cours (net)", "code": "21/22/23-281", "amount": ab},
            {"ref": "AC", "label": "Immobilisations financières (net)", "code": "26/27-296", "amount": ac},
            {"ref": "AD", "label": "Stocks et en-cours (net)", "code": "3-39", "amount": ad},
            {"ref": "AE", "label": "Clients, État & créances assimilées (net)", "code": "41/409/4456", "amount": ae},
            {"ref": "AF", "label": "Disponibilités & trésorerie active", "code": "50-58", "amount": af},
            {"ref": "AG", "label": "TOTAL DE L'ACTIF", "isTotal": True, "amount": total_actif},
        ],
        "1": [
            {"ref": "BA", "label": "Capital émis, primes & compte de l'exploitant", "code": "101/103/108", "amount": ba},
            {"ref": "BB", "label": "Réserves, écarts & report à nouveau", "code": "104-107/11", "amount": bb},
            {"ref": "BC", "label": "Résultat net de l'exercice", "code": "12", "amount": bc},
            {"ref": "BD", "label": "Passifs non courants (emprunts, subventions, provisions)", "code": "13/15/16/17", "amount": bd},
            {"ref": "BE", "label": "Fournisseurs et comptes rattachés", "code": "40", "amount": be},
            {"ref": "BF", "label": "Dettes fiscales, sociales & autres créditeurs", "code": "42-48/519", "amount": bf},
            {"ref": "BG", "label": "TOTAL DU PASSIF", "isTotal": True, "amount": total_passif},
        ],
        "2": [
            {"ref": "RA", "label": "Production de l'exercice / Chiffre d'affaires", "code": "70/72/73/74", "amount": ra},
            {"ref": "RB", "label": "Achats consommés", "code": "60", "amount": rb},
            {"ref": "RC", "label": "Services extérieurs & autres consommations", "code": "61/62", "amount": rc},
            {"ref": "RF", "label": "Valeur ajoutée d'exploitation (VA)", "isTotal": True, "amount": va},
            {"ref": "RD", "label": "Charges de personnel", "code": "63", "amount": rd},
            {"ref": "RE", "label": "Impôts, taxes et versements assimilés (hors TAP)", "code": "64", "amount": re_tax},
            {"ref": "RG", "label": "Excédent Brut d'Exploitation (EBE)", "isTotal": True, "amount": ebe},
            {"ref": "RI", "label": "Autres produits opérationnels & reprises", "code": "75/78/79", "amount": round(autres_prod_op + reprises_pv, 2)},
            {"ref": "RJ", "label": "Autres charges opérationnelles & dotations amort.", "code": "65/68", "amount": round(autres_chg_op + dotations_amort, 2)},
            {"ref": "RK", "label": "Résultat financier net (76 - 66)", "code": "76/66", "amount": round(prod_fin - chg_fin, 2)},
            {"ref": "RL", "label": "Impôts sur les bénéfices (IBS)", "code": "69", "amount": ibs_cpt},
            {"ref": "RH", "label": "RÉSULTAT NET DE L'EXERCICE", "isTotal": True, "amount": resultat_net},
        ],
        "3": [
            {"ref": "F1", "label": "Flux nets de trésorerie générés par l'exploitation", "amount": flux_exploitation},
            {"ref": "F2", "label": "Flux nets de trésorerie liés aux investissements", "amount": flux_investissement},
            {"ref": "F3", "label": "Flux nets de trésorerie liés au financement", "amount": flux_financement},
            {"ref": "FT", "label": "VARIATION NETTE DE TRÉSORERIE", "isTotal": True, "amount": variation_tresorerie},
        ],
        "4": [
            {"ref": "V1", "label": "Réserves & report à nouveau d'ouverture", "code": "106/11", "amount": bb},
            {"ref": "V2", "label": "Capital social & apports de l'exercice", "code": "101/108", "amount": ba},
            {"ref": "V3", "label": "Résultat net de l'exercice", "code": "12", "amount": resultat_net},
            {"ref": "VT", "label": "CAPITAUX PROPRES AU 31/12", "isTotal": True, "amount": round(ba + bb + resultat_net, 2)},
        ],
        "5": t6_rows,
        "6": t7_rows,
        "7": t8_rows,
        "8": t9_rows,
        "9": t10_rows,
        "10": t11_rows,
        "11": t12_rows,
        "12": t13_rows,
        "13": [
            {"ref": "G1", "label": "Chiffre d'affaires imposable", "code": "70", "amount": round(ra, 2)},
            {"ref": "G2", "label": "TVA collectée (opérations imposables)", "code": "4457", "amount": round(tva_collectee, 2)},
            {"ref": "G3", "label": "TVA déductible (biens & services)", "code": "4456", "amount": round(tva_deductible, 2)},
            {"ref": "G3P", "label": "Précompte TVA reportable", "code": "4456", "amount": round(precompte_tva, 2)},
            {"ref": "G4", "label": "IRG retenu à la source (salaires)", "code": "442", "amount": irg_salaires},
            {"ref": "G5", "label": "Acomptes provisionnels IBS", "code": "444", "amount": ibs_acomptes},
            {"ref": "G6", "label": "Droits de timbre fiscal encaissés / payés", "code": "645", "amount": timbre_fiscal},
            {"ref": "GT", "label": "TOTAL NET À PAYER G50", "isTotal": True, "amount": g50_total},
        ],
        "14": t14_rows,
        "15": t15_rows,
        "16": t16_rows,
    }

    return {
        "bilanActif": {
            "AA": aa,
            "AB": ab,
            "AC": ac,
            "AD": ad,
            "AE": ae,
            "AF": af,
            "AG": total_actif,
        },
        "bilanPassif": {
            "BA": ba,
            "BB": bb,
            "BC": bc,
            "BD": bd,
            "BE": be,
            "BF": bf,
            "BG": total_passif,
        },
        "tcr": {
            "RA": ra,
            "RB": rb,
            "RC": rc,
            "RD": rd,
            "RE": re_tax,
            "RF": va,
            "RG": ebe,
            "RH": resultat_net,
        },
        "tft": {
            "F1": flux_exploitation,
            "F2": flux_investissement,
            "F3": flux_financement,
            "FT": variation_tresorerie,
        },
        "tvcp": {
            "V1": bb,
            "V2": ba,
            "V3": resultat_net,
            "VT": round(ba + bb + resultat_net, 2),
        },
        "g50": {
            "G1": round(ra, 2),
            "G2": round(tva_collectee, 2),
            "G3": round(tva_deductible, 2),
            "G4": irg_salaires,
            "G5": ibs_acomptes,
            "GT": g50_total,
            "precompteTva": precompte_tva,
        },
        "tables": tables,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "summary": {
            "totalActif": total_actif,
            "totalPassif": total_passif,
            "chiffreAffaires": ra,
            "resultatNet": resultat_net,
            "tresorerieNette": af,
            "tvaAPayer": tva_a_payer,
            "precompteTva": precompte_tva,
        },
    }


def audit_ledger(entries: List[Dict[str, Any]], fiscal_year: int = 2024) -> Dict[str, Any]:
    results = []
    total_errors = 0
    total_warnings = 0

    for entry in entries:
        res = validate_entry(entry, fiscal_year)
        total_errors += len(res["errors"])
        total_warnings += len(res["warnings"])
        results.append({
            "entryId": entry.get("id"),
            "description": entry.get("description"),
            "date": entry.get("date"),
            "validation": res,
        })

    liasse = compute_liasse(entries)

    return {
        "entriesChecked": len(entries),
        "totalErrors": total_errors,
        "totalWarnings": total_warnings,
        "compliant": total_errors == 0,
        "entryReports": results,
        "liasse": liasse,
    }


def main() -> None:
    try:
        raw = sys.stdin.read()
        payload = json.loads(raw or "{}")
    except Exception as exc:
        print(json.dumps({"error": f"Invalid JSON input: {exc}"}))
        sys.exit(1)

    action = payload.get("action", "validate_entries")
    fiscal_year = int(payload.get("fiscalYear", 2024))

    if action == "validate_entries":
        entries = payload.get("entries") or []
        reports = [validate_entry(e, fiscal_year) for e in entries]
        print(json.dumps({"reports": reports}, ensure_ascii=False))
    elif action == "compute_liasse":
        entries = payload.get("entries") or []
        print(json.dumps(compute_liasse(entries), ensure_ascii=False))
    elif action == "audit_ledger":
        entries = payload.get("entries") or []
        print(json.dumps(audit_ledger(entries, fiscal_year), ensure_ascii=False))
    else:
        print(json.dumps({"error": f"Unknown action: {action}"}))
        sys.exit(1)


if __name__ == "__main__":
    main()
