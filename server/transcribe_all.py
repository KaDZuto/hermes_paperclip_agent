import os
import httpx
import json

AUDIO_DIR = r"C:\Users\Alexius\Downloads\Asuna_Motion_VAD_final (2)\repo\Копия menu_voice"
SERVER_URL = "http://127.0.0.1:8009/stt"
OUTPUT_FILE = os.path.join(AUDIO_DIR, "transcriptions.txt")

def main():
    files = [f for f in os.listdir(AUDIO_DIR) if f.endswith(".ogg")]
    files.sort()

    print(f"Found {len(files)} files. Starting transcription...")

    with open(OUTPUT_FILE, "w", encoding="utf-8") as out:
        for i, filename in enumerate(files, 1):
            filepath = os.path.join(AUDIO_DIR, filename)
            print(f"[{i}/{len(files)}] Processing {filename}...", end=" ", flush=True)

            try:
                with open(filepath, "rb") as audio_file:
                    files_payload = {"audio": (filename, audio_file, "audio/ogg")}
                    response = httpx.post(SERVER_URL, files=files_payload, timeout=60.0)

                    if response.status_code == 200:
                        result = response.json()
                        text = result.get("text", "").strip()
                        out.write(f"{filename}: {text}\n")
                        print(f"Done: {text}")
                    else:
                        print(f"Error {response.status_code}: {response.text}")
                        out.write(f"{filename}: ERROR {response.status_code}\n")
            except Exception as e:
                print(f"Exception: {e}")
                out.write(f"{filename}: EXCEPTION {str(e)}\n")

    print(f"\nFinished! Results saved to {OUTPUT_FILE}")

if __name__ == "__main__":
    main()
