"""Read-only comparison of the Cubism-authored X draft with its pre-edit backup."""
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


def strip(obj, *keys):
    return {k: v for k, v in obj.items() if k not in keys}


def form(obj, keys):
    guid = next(g['form'] for g in obj['grid'] if dict(g['keys']) == keys)
    return next(f for f in obj['forms'] if f['guid'] == guid)


def main():
    before = Cmo(HERE / 'Ren_base10_before_x.cmo3')
    after = Cmo(BASE / 'Ren_base10.cmo3')
    a, b = before.summarize(), after.summarize()
    old = {o['id']: o for o in a['meshes'] + a['deformers']}
    new = {o['id']: o for o in b['meshes'] + b['deformers']}
    names = {o['name']: o for o in b['meshes'] + b['deformers']}
    expected = {'Face_Warp', 'Hair_Y_Follow', 'ear_L', 'ear_R', 'neck-clavicle', 'neck_shadow'}
    x_names = {'Face_Warp', 'Hair_Y_Follow', 'ear_L', 'ear_R', 'Neck_X_Follow'}
    changes = {o['name']: [k for k in o if k != 'editable_mesh_sha256' and o[k] != new[i].get(k)]
               for i, o in old.items()}
    changes = {n: fields for n, fields in changes.items() if fields}
    checks = {
        'backup_matches_initial_sha256': hashlib.sha256(before.data).hexdigest() == 'c9a6f11a77f720c7749419ea9cb991fe7651dc4e52d86fac4164f4033d7ff109',
        'all_original_ids_retained': set(old) <= set(new),
        'only_neck_x_parent_added': {o['name'] for i, o in new.items() if i not in old} == {'Neck_X_Follow'},
        'all_parameter_definitions_preserved': a['parameters'] == b['parameters'],
        'all_mesh_topology_preserved': mesh_data(before) == mesh_data(after),
        'all_images_and_placement_preserved': all(o['image'] == new[o['id']]['image'] for o in a['meshes']),
        'only_expected_original_objects_changed': set(changes) == expected,
        'other_rig_data_preserved_including_iris_expression_z_and_hair_linkages': all(strip(o, 'editable_mesh_sha256') == strip(new[i], 'editable_mesh_sha256') for i, o in old.items() if o['name'] not in expected),
        'physics_and_atlas_count_preserved': a['physics'] == b['physics'] and a['atlas_count'] == b['atlas_count'],
        'exactly_five_x_bound_objects': {o['name'] for o in new.values() if any(v['parameter'] == 'ParamAngleX' for v in o['bindings'])} == x_names,
        'all_x_keys_minus30_zero_plus30': all(next(v['keys'] for v in names[n]['bindings'] if v['parameter'] == 'ParamAngleX') == [-30, 0, 30] for n in x_names),
        'neck_parent_hierarchy': names['Neck_X_Follow']['parent'] == 'Neck-Clavicle' and all(names[n]['parent'] == 'Neck_X_Follow' for n in ('neck-clavicle', 'neck_shadow')),
    }
    for n in ('Face_Warp', 'Hair_Y_Follow', 'ear_L', 'ear_R'):
        obj = names[n]
        prior = old[obj['id']]
        checks[n + '_existing_y_bindings_preserved'] = [v for v in obj['bindings'] if v['parameter'] != 'ParamAngleX'] == prior['bindings']
        checks[n + '_all_y_forms_exact_at_x_zero'] = all(strip(form(obj, dict(g['keys']) | {'ParamAngleX': 0}), 'guid') == strip(form(prior, dict(g['keys'])), 'guid') for g in prior['grid'])
    regular = np.array([(x / 5, y / 5, 1) for y in range(6) for x in range(6)])
    parent = names['Neck_X_Follow']
    pp = positions(after, parent['name'], form(parent, {'ParamAngleX': 0})['guid'])
    transform = np.linalg.lstsq(regular, pp, rcond=None)[0]
    affine_error = float(np.max(np.abs(regular @ transform - pp)))
    errors = {'neutral_parent_affine_error': affine_error}
    checks['neck_neutral_parent_is_affine'] = affine_error < 1e-5
    for n in ('neck-clavicle', 'neck_shadow'):
        obj = names[n]
        prior = old[obj['id']]
        max_error = 0.0
        for f in prior['forms']:
            current = positions(after, n, f['guid'])
            remapped = np.column_stack([current, np.ones(len(current))]) @ transform
            max_error = max(max_error, float(np.max(np.abs(remapped - positions(before, n, f['guid'])))))
        errors[n] = max_error
        checks[n + '_all_original_forms_reconstruct_within_1e_5'] = max_error < 1e-5
        checks[n + '_original_keys_and_nonposition_attributes_preserved'] = prior['grid'] == obj['grid'] and prior['bindings'] == obj['bindings'] and [strip(f, 'positions_sha256', 'positions_bbox') for f in prior['forms']] == [strip(f, 'positions_sha256', 'positions_bbox') for f in obj['forms']]
    grid_errors = []
    for obj in new.values():
        wanted = set(itertools.product(*(v['keys'] for v in obj['bindings'])))
        got = [tuple(dict(g['keys'])[v['parameter']] for v in obj['bindings']) for g in obj['grid']]
        if set(got) != wanted or len(got) != len(set(got)) or any(g['form'] not in {f['guid'] for f in obj['forms']} for g in obj['grid']):
            grid_errors.append(obj['id'])
    checks['all_key_grids_complete_unique_and_resolved'] = not grid_errors
    checks['files_unchanged_during_read'] = all(c.data == c.path.read_bytes() for c in (before, after))
    result = {
        'checked_at_utc': datetime.now(timezone.utc).isoformat(),
        'scope': 'Saved CMO3 structural comparison and neutral-parent affine reconstruction. GUI checks are reported separately. No runtime, XY-corner or Z-compound acceptance.',
        'all_static_checks_pass': all(checks.values()), 'checks': checks,
        'changes': changes, 'coordinate_errors': errors, 'grid_errors': grid_errors,
        'counts': {k: len(b[k]) for k in ('meshes', 'deformers', 'parameters')},
        'files': {label: {'path': str(c.path), 'bytes': len(c.data), 'sha256': hashlib.sha256(c.data).hexdigest()} for label, c in [('before', before), ('after', after)]},
    }
    (HERE / 'after_inventory.json').write_text(json.dumps(b, ensure_ascii=False, indent=2), encoding='utf-8')
    (HERE / 'verification.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(result, ensure_ascii=False, indent=2))
    if not result['all_static_checks_pass']:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
