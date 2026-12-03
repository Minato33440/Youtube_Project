"""Read-only verification of Cubism's Y20 -> Y30 shape remapping; never writes CMO3."""
from pathlib import Path
from datetime import datetime, timezone
import hashlib
import itertools
import json
import sys
import numpy as np

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
BASE = HERE.parent
sys.path.insert(0, str(BASE / 'head_y_implementation_20261008'))
from verify_head_y import Cmo, positions, mesh_data

TARGETS = {'hair_front_C', 'ear_R', 'ear_L', 'neck_shadow', 'Face_Warp',
           'Hair_ahoge_wrap', 'Jaw_Open', 'Hair_Side_L_Sway', 'Hair_Side_R_Sway',
           'Mouth_Y_Follow', 'Hair_Y_Follow', 'Hair_Front_L', 'Hari_Front_R',
           'hair_back_2', 'Neck-Clavicle', 'Hair_Base_Warp'}
Y = 'ParamAngleY'

def form_map(obj):
    forms = {f['guid']: f for f in obj['forms']}
    return {tuple(sorted(map(tuple, g['keys']))): forms[g['form']] for g in obj['grid']}

def content(form):
    return {k: v for k, v in form.items() if k != 'guid'}

def metadata(obj):
    return {k: v for k, v in obj.items() if k not in ('forms', 'grid', 'editable_mesh_sha256')}

def main():
    before = Cmo(HERE / 'Ren_base11_before_y_limit.cmo3')
    after = Cmo(BASE / 'Ren_base11.cmo3')
    a, b = before.summarize(), after.summarize()
    old = {o['name']: o for o in a['meshes'] + a['deformers']}
    new = {o['name']: o for o in b['meshes'] + b['deformers']}
    checks = {
        'protected_backup_hash': hashlib.sha256(before.data).hexdigest() == '20fd58e484695a6e6520aaa9b807d650d4eabc36602d53e0a7177fab511f3fb4',
        'original_base10_2_hash_unchanged': hashlib.sha256((BASE / 'Ren_base10(2).cmo3').read_bytes()).hexdigest() == 'de2edf7189c226699677de1c3698a8e27fbab0d4bd335272eb78c550d57a10d4',
        'parameter_definitions_unchanged': a['parameters'] == b['parameters'],
        'object_set_unchanged': set(old) == set(new),
        'metadata_bindings_images_clips_and_parents_unchanged': all(metadata(o) == metadata(new[n]) for n, o in old.items()),
        'mesh_topology_unchanged': mesh_data(before) == mesh_data(after),
        'physics_atlas_count_and_layered_sources_unchanged': all(a[k] == b[k] for k in ('physics', 'atlas_count', 'layered_sources')),
        'y_targets_exact': {n for n, o in new.items() if any(v['parameter'] == Y for v in o['bindings'])} == TARGETS,
    }
    errors, preserved_errors, other_errors, remap_errors = [], [], [], []
    details, preserved_count = {}, 0
    for name, obj in new.items():
        expected = set(itertools.product(*(v['keys'] for v in obj['bindings'])))
        got = [tuple(dict(g['keys'])[v['parameter']] for v in obj['bindings']) for g in obj['grid']]
        if set(got) != expected or len(got) != len(set(got)) or any(g['form'] not in {f['guid'] for f in obj['forms']} for g in obj['grid']):
            errors.append(name)
        fm, nm = form_map(old[name]), form_map(obj)
        if set(fm) != set(nm):
            errors.append(name + ': changed grid keys')
            continue
        if name not in TARGETS:
            if {k: content(v) for k, v in fm.items()} != {k: content(v) for k, v in nm.items()}:
                other_errors.append(name)
            continue
        maxima, attr_diffs = [], []
        for key, nf in nm.items():
            values = dict(key)
            if values[Y] != 30:
                preserved_count += 1
                if content(nf) != content(fm[key]):
                    preserved_errors.append([name, list(key)])
                continue
            zero = tuple(sorted({**values, Y: 0}.items()))
            f0, f30 = fm[zero], fm[key]
            p0 = positions(before, name, f0['guid'])
            p30 = positions(before, name, f30['guid'])
            actual = positions(after, name, nf['guid'])
            delta = float(np.max(np.abs(actual - (p0 + (p30 - p0) * (2 / 3)))))
            maxima.append(delta)
            # The endpoint change should affect positions only in this model.
            attrs = lambda f: {k: v for k, v in content(f).items() if not k.startswith('positions_')}
            if attrs(f0) != attrs(f30) or attrs(nf) != attrs(f30):
                attr_diffs.append({'key': list(key), 'zero': attrs(f0), 'old30': attrs(f30), 'new30': attrs(nf)})
            if delta > 1e-4:
                remap_errors.append([name, list(key), delta])
        details[name] = {'upper_forms_checked': len(maxima), 'max_local_coordinate_error': max(maxima, default=0), 'attribute_differences': attr_diffs}
    checks.update({
        'complete_unique_resolved_key_grids': not errors,
        'all_non_y_rig_forms_unchanged': not other_errors,
        'all_y_zero_and_minus30_forms_exactly_preserved': not preserved_errors,
        'new_plus30_equals_old20_within_1e_4': not remap_errors,
        'y_form_non_position_attributes_unchanged': not any(d['attribute_differences'] for d in details.values()),
        'files_stable_during_read': before.data == before.path.read_bytes() and after.data == after.path.read_bytes(),
    })
    result = {'checked_at_utc': datetime.now(timezone.utc).isoformat(),
              'scope': 'Internal CAFF reader, local form coordinates and rig structure; separate from visual and runtime acceptance.',
              'checks': checks, 'all_static_checks_pass': all(checks.values()),
              'y_zero_and_minus30_forms_checked': preserved_count, 'target_details': details,
              'grid_errors': errors, 'preservation_errors': preserved_errors, 'non_y_errors': other_errors, 'remap_errors': remap_errors,
              'counts': {k: len(b[k]) for k in ('meshes', 'deformers', 'parameters')},
              'files': {label: {'path': str(c.path), 'bytes': len(c.data), 'sha256': hashlib.sha256(c.data).hexdigest()} for label, c in [('before', before), ('after', after)]}}
    (HERE / 'verification.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(result, ensure_ascii=False, indent=2))
    if not result['all_static_checks_pass']:
        raise SystemExit(1)

if __name__ == '__main__':
    main()
