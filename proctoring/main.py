import cv2
import numpy as np
from fastapi import FastAPI, File, UploadFile
from ultralytics import YOLO
import io
from PIL import Image

app = FastAPI()

# Load YOLOv8 model (Nano version for high speed)
model = YOLO("yolov8n.pt")

@app.post("/detect")
async def detect_violations(file: UploadFile = File(...)):
    # Read image
    contents = await file.read()
    nparr = np.frombuffer(contents, np.uint8)
    img = cv2.imdecode(nparr, cv2.IMREAD_COLOR)

    # Run inference
    results = model(img, conf=0.4, verbose=False)
    
    persons = 0
    phones = 0
    
    # Class IDs for YOLOv8 (COCO dataset)
    # 0: person
    # 67: cell phone
    for result in results:
        for box in result.boxes:
            cls = int(box.cls[0])
            if cls == 0:
                persons += 1
            elif cls == 67:
                phones += 1

    violation = False
    violation_type = None

    if phones > 0:
        violation = True
        violation_type = "phone"
    elif persons > 1:
        violation = True
        violation_type = "multiple_persons"
    elif persons == 0:
        violation = True
        violation_type = "no_face"

    return {
        "persons": persons,
        "phones": phones,
        "violation": violation,
        "type": violation_type
    }

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
