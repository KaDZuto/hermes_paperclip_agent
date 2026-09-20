import os
import json
import shutil
import glob

def generate_expressions():
    base_models_dir = 'resources/models'
    source_model = 'asuna_01'
    source_exp_dir = os.path.join(base_models_dir, source_model, 'exp')

    if not os.path.exists(source_exp_dir):
        print(f"Error: Source expression directory {source_exp_dir} not found.")
        return

    # 1. Get all .exp.json files from asuna_01
    exp_files = glob.glob(os.path.join(source_exp_dir, '*.exp.json'))
    print(f"Found {len(exp_files)} expression files in {source_model}.")

    # 2. Get all other models
    all_entries = os.listdir(base_models_dir)
    target_models = [e for e in all_entries if e.startswith('asuna_') and e != source_model and os.path.isdir(os.path.join(base_models_dir, e))]

    manifest_path = os.path.join('resources', 'models_manifest.json')
    with open(manifest_path, 'r', encoding='utf-8') as f:
        manifest = json.load(f)

    for model_id in target_models:
        print(f"Processing {model_id}...")
        model_dir = os.path.join(base_models_dir, model_id)
        target_exp_dir = os.path.join(model_dir, 'exp')

        # Create exp dir if needed
        os.makedirs(target_exp_dir, exist_ok=True)

        # Copy files
        for exp_file in exp_files:
            filename = os.path.basename(exp_file)
            shutil.copy2(exp_file, os.path.join(target_exp_dir, filename))

        # Update model.json
        model_json_path = os.path.join(model_dir, f'{model_id}.model.json')
        if os.path.exists(model_json_path):
            with open(model_json_path, 'r', encoding='utf-8') as f:
                model_data = json.load(f)

            if 'expressions' not in model_data:
                model_data['expressions'] = []

            # Add expressions that aren't already there (by name)
            existing_names = {exp['name'] for exp in model_data['expressions']}

            for exp_file in exp_files:
                filename = os.path.basename(exp_file)
                exp_name = filename.replace('.exp.json', '')
                if exp_name not in existing_names:
                    model_data['expressions'].append({
                        "name": exp_name,
                        "file": f"exp/{filename}"
                    })

            with open(model_json_path, 'w', encoding='utf-8') as f:
                json.dump(model_data, f, indent=2, ensure_ascii=False)
        else:
            print(f"Warning: {model_json_path} not found.")

        # Update manifest
        for entry in manifest:
            if entry['id'] == model_id:
                entry['expressions'] = len(model_data['expressions'])
                break

    # Save updated manifest
    with open(manifest_path, 'w', encoding='utf-8') as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)

    print("Done! All models updated and manifest synced.")

if __name__ == '__main__':
    generate_expressions()
