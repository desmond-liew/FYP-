# Lost and Found Smart Mobile Application

## Overview
This package contains the complete installation kit for the Campus Lost and Found system, developed for the UNIMAS community. The platform utilizes a mobile-first architecture featuring automated spatial matching via the Haversine formula, real-time Firebase push notifications, integrated peer-to-peer messaging, and a self-service item resolution model.

## System Architecture & Tech Stack
* **Frontend:** Flutter / Dart (Provided as a compiled Android `.apk`)
* **Backend API:** Node.js with Express.js and Multer
* **Database:** MySQL (Relational data storage)
* **External Services:** Firebase Cloud Messaging (FCM) & OpenStreetMap API

---

## Prerequisites
To evaluate and run this system locally, the following software must be installed on the host machine:
1. **XAMPP / WAMP / MAMP:** To host the local MySQL database server.
2. **Node.js (v16 or higher):** To execute the backend API server.
3. **Android Device or Emulator:** To install and test the compiled Flutter mobile application.

---

## Installation & Setup Guide

### Step 1: Database Initialization
1. Launch **XAMPP** and start the **Apache** and **MySQL** modules.
2. Open your browser and navigate to `http://localhost/phpmyadmin`.
3. Create a new database named exactly `lost_and_found_db`.
4. Navigate to the **Import** tab.
5. Select the provided `lost_and_found_db.sql` file from this installation kit and click **Go** to execute the import.
   * *Note: This will automatically generate the `admin`, `user`, `item`, `message`, and `notification` tables, pre-populated with system testing data.*

### Step 2: Backend API Setup
1. Open a terminal or command prompt and navigate to the extracted backend folder.
2. Install the necessary server dependencies by running:
   ```bash
   npm install
3. Ensure the .env file and firebase-key.json file are present in the root of the backend folder. The .env file is pre-configured for local XAMPP credentials (username root with a blank password).
4. Start the backend server by running:
   ```bash
   npm start

### Step 3: Mobile Application Installation
1. Locate the provided compiled Android application file: app-release.apk.
2. Transfer the .apk file to a physical Android device or drag-and-drop it into an active Android Studio / Bluestacks emulator.
3. Follow the on-screen prompts on the device to install the application.
4. Important: Ensure the mobile device or emulator is connected to the same local network (Wi-Fi) as the backend server so it can successfully resolve API requests.

## Testing Credentials
To bypass the registration process during evaluation, you may log in using the following pre-configured accounts from the database dump:

Administrator Account (Dashboard Interface)
Email: admin@unimas.my
Password: adminpassword123

## Key Features to Evaluate
During the system demonstration, the following core functionalities are available for testing:
Automated Spatial Matching: Submit a new "Lost" report. The Node.js backend calculates the great-circle distance (Haversine formula) against existing "Found" items within a 1.0km radius.
2. Real-Time Push Notifications: Observe the FCM alert triggered automatically if the system detects a potential keyword and location match for a newly submitted item.
3. Map Visualization: Utilize the OpenStreetMap integration to view and drop precise GPS pins when reporting an item.
4. Peer-to-Peer Messaging: Open an item detail page and initiate a secure chat to coordinate retrieval.
5. Self-Service Resolution: As an item owner, update the status of your item to Resolved to close the recovery loop independently.