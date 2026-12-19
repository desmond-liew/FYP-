require('dotenv').config();
const express = require('express');
const mysql = require('mysql2');
const bcrypt = require('bcrypt');
const cors = require('cors');
// --- NEW: Import multer and path for image uploading ---
const multer = require('multer');
const path = require('path');
// --- NEW: Import and initialize Firebase Admin ---
const admin = require("firebase-admin");
const serviceAccount = require("./firebase-key.json"); // The file you just downloaded

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});

const app = express();
app.use(express.json()); // Allows the server to accept JSON data from Flutter
app.use(cors());         // Allows Flutter to communicate with this local server

// --- NEW: Serve the uploads folder publicly so Flutter can display the images ---
app.use('/uploads', express.static('uploads'));

// --- NEW: Configure Multer storage ---
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, 'uploads/'); // Saves images to the 'uploads' folder
    },
    filename: (req, file, cb) => {
        // Renames the file to the current timestamp to prevent duplicate names
        cb(null, Date.now() + path.extname(file.originalname)); 
    }
});
const upload = multer({ storage: storage });

// ==========================================
// 1. Database Connection
// ==========================================
const db = mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'lost_and_found_db'
});

db.connect((err) => {
    if (err) throw err;
    console.log('Connected to MySQL Database successfully!');
});

// ==========================================
// 2. Registration API Endpoint
// ==========================================
app.post('/api/register', async (req, res) => {
    const { fullName, email, phone, password, securityQuestion, securityAnswer } = req.body;

    if (!fullName || !email || !phone || !password) {
        return res.status(400).json({ message: 'All fields are required' });
    }

    try {
        db.query('SELECT * FROM User WHERE userEmail = ?', [email], async (err, result) => {
            if (err) throw err;

            if (result.length > 0) {
                return res.status(409).json({ message: 'Email is already registered' });
            }

            const hashedPassword = await bcrypt.hash(password, 10);
            const insertQuery = `INSERT INTO User (userName, userEmail, userPhone, userPassword, securityQuestion, securityAnswer) VALUES (?, ?, ?, ?, ?, ?)`;
            
            db.query(insertQuery, [fullName, email, phone, hashedPassword, securityQuestion, securityAnswer.toLowerCase()], (err, result) => {
                if (err) {
                    console.error(err);
                    return res.status(500).json({ message: 'Database error during registration' });
                }
                res.status(201).json({ message: 'User registered successfully!' });
            });
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error' });
    }
});

// 1. Get user's security question
app.get('/api/forgot-password/question/:email', (req, res) => {
    db.query('SELECT securityQuestion FROM User WHERE userEmail = ?', [req.params.email], (err, results) => {
        if (err || results.length === 0) return res.status(404).json({ message: 'User not found' });
        res.status(200).json({ question: results[0].securityQuestion });
    });
});

// 2. Verify answer and update password
app.post('/api/forgot-password/reset', async (req, res) => {
    const { email, answer, newPassword } = req.body;
    
    db.query('SELECT securityAnswer FROM User WHERE userEmail = ?', [email], async (err, results) => {
        if (err || results.length === 0) return res.status(404).json({ message: 'Error' });

        // Simple check (case-insensitive)
        if (results[0].securityAnswer.toLowerCase() === answer.toLowerCase()) {
            const newHashed = await bcrypt.hash(newPassword, 10);
            db.query('UPDATE User SET userPassword = ? WHERE userEmail = ?', [newHashed, email], (updateErr) => {
                if (updateErr) return res.status(500).json({ message: 'Update failed' });
                res.status(200).json({ message: 'Password reset successful!' });
            });
        } else {
            res.status(401).json({ message: 'Wrong answer!' });
        }
    });
});

// ==========================================
// 3. Login API Endpoint
// ==========================================
app.post('/api/login', (req, res) => {
    const { email, password } = req.body;

    if (!email || !password) {
        return res.status(400).json({ message: 'Email and password are required' });
    }

    try {
        db.query('SELECT * FROM User WHERE userEmail = ?', [email], async (err, results) => {
            if (err) throw err;

            if (results.length === 0) {
                return res.status(401).json({ message: 'Invalid email or password' });
            }

            const user = results[0];
            const isPasswordMatch = await bcrypt.compare(password, user.userPassword);

            if (!isPasswordMatch) {
                return res.status(401).json({ message: 'Invalid email or password' });
            }

            // --- NEW: BLOCK SUSPENDED USERS ---
            if (user.isSuspended === 1) {
                return res.status(403).json({ message: 'Your account has been suspended by an Administrator.' });
            }

            res.status(200).json({ 
                message: 'Login successful!',
                user: {
                    userID: user.userID,
                    name: user.userName,
                    email: user.userEmail,
                    phone: user.userPhone
                }
            });
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error during login' });
    }
});

// ==========================================
// 3.5 SECURITY: Suspend & Reactivation Requests
// ==========================================

// --- Auto-suspend user after 3 failed login attempts ---
app.put('/api/suspend-by-email', (req, res) => {
    const { email } = req.body;
    
    if (!email) return res.status(400).json({ message: 'Email required' });

    db.query('UPDATE User SET isSuspended = 1 WHERE userEmail = ?', [email], (err) => {
        if (err) {
            console.error(err);
            return res.status(500).json({ message: 'Database error' });
        }
        res.status(200).json({ message: 'Account suspended due to security policy' });
    });
});

// --- User submits a reason to reactivate their account ---
app.post('/api/request-activation', (req, res) => {
    const { email, reason } = req.body;
    
    if (!email || !reason) return res.status(400).json({ message: 'Email and reason required' });

    db.query('UPDATE User SET suspensionReason = ? WHERE userEmail = ?', [reason, email], (err) => {
        if (err) {
            console.error(err);
            return res.status(500).json({ message: 'Database error' });
        }
        res.status(200).json({ message: 'Activation request sent to admin' });
    });
});

// ==========================================
// 4. ADMIN API ENDPOINTS
// ==========================================
app.post('/api/admin/login', (req, res) => {
    const { email, password } = req.body;

    if (!email || !password) {
        return res.status(400).json({ message: 'Email and password are required' });
    }

    // Safely query the database without the outer try...catch
    db.query('SELECT * FROM Admin WHERE adminEmail = ?', [email], async (err, results) => {
        // 1. Handle DB errors safely so the server DOES NOT crash
        if (err) {
            console.error("Admin Login DB Error:", err);
            return res.status(500).json({ message: 'Database error during admin login' });
        }

        // 2. Check if the email exists
        if (results.length === 0) {
            return res.status(401).json({ message: 'Invalid admin credentials' });
        }

        // 3. Verify the password
        const admin = results[0];
        try {
            const isPasswordMatch = await bcrypt.compare(password, admin.adminPassword);

            if (!isPasswordMatch) {
                return res.status(401).json({ message: 'Invalid admin credentials' });
            }

            // 4. Success!
            res.status(200).json({ 
                message: 'Admin Login successful!',
                admin: { id: admin.adminID, name: admin.adminName, email: admin.adminEmail }
            });
        } catch (bcryptError) {
            console.error("Password comparison error:", bcryptError);
            return res.status(500).json({ message: 'Server error verifying password' });
        }
    });
});

app.post('/api/admin/register', async (req, res) => {
    const { fullName, email, phone, password } = req.body;

    if (!fullName || !email || !phone || !password) {
        return res.status(400).json({ message: 'All fields are required' });
    }

    try {
        db.query('SELECT * FROM Admin WHERE adminEmail = ?', [email], async (err, result) => {
            if (err) throw err;
            if (result.length > 0) return res.status(409).json({ message: 'Admin email already exists' });

            const hashedPassword = await bcrypt.hash(password, 10);
            const insertQuery = `INSERT INTO Admin (adminName, adminEmail, adminPhone, adminPassword) VALUES (?, ?, ?, ?)`;
            
            db.query(insertQuery, [fullName, email, phone, hashedPassword], (err, result) => {
                if (err) return res.status(500).json({ message: 'Database error' });
                res.status(201).json({ message: 'Admin registered successfully!' });
            });
        });
    } catch (error) {
        res.status(500).json({ message: 'Server error' });
    }
});

// --- ADMIN: Get Top-Level Analytics ---
app.get('/api/admin/stats', (req, res) => {
    const qUsers = 'SELECT COUNT(*) as count FROM User';
    const qLost = 'SELECT COUNT(*) as count FROM Item WHERE status = "Lost"';
    const qFound = 'SELECT COUNT(*) as count FROM Item WHERE status = "Found"';
    const qResolved = 'SELECT COUNT(*) as count FROM Item WHERE status = "Resolved"';

    db.query(qUsers, (err1, res1) => {
        db.query(qLost, (err2, res2) => {
            db.query(qFound, (err3, res3) => {
                db.query(qResolved, (err4, res4) => {
                    if (err1 || err2 || err3 || err4) return res.status(500).json({ message: 'DB Error' });
                    res.status(200).json({
                        totalUsers: res1[0].count,
                        activeLost: res2[0].count,
                        activeFound: res3[0].count,
                        totalResolved: res4[0].count
                    });
                });
            });
        });
    });
});

// --- ADMIN: Change Item Status ---
app.put('/api/admin/items/:id/status', (req, res) => {
    const { status } = req.body;
    db.query('UPDATE Item SET status = ? WHERE itemID = ?', [status, req.params.id], (err) => {
        if (err) return res.status(500).json({ message: 'Database error' });
        res.status(200).json({ message: 'Status updated successfully' });
    });
});

// --- ADMIN: Get All Users ---
app.get('/api/admin/users', (req, res) => {
    db.query('SELECT userID, userName, userEmail, userPhone, isSuspended, suspensionReason FROM User ORDER BY userID DESC', (err, results) => {
        if (err) return res.status(500).json({ message: 'Database error' });
        res.status(200).json(results);
    });
});

// --- ADMIN: Suspend/Unsuspend User ---
app.put('/api/admin/users/:id/suspend', (req, res) => {
    const { isSuspended } = req.body;
    
    // If the admin is activating the user (isSuspended = 0), we should erase the old reason
    const reason = isSuspended === 1 ? undefined : null; 

    let updateQuery;
    let queryParams;

    if (isSuspended === 0) {
        updateQuery = 'UPDATE User SET isSuspended = ?, suspensionReason = NULL WHERE userID = ?';
        queryParams = [isSuspended, req.params.id];
    } else {
        updateQuery = 'UPDATE User SET isSuspended = ? WHERE userID = ?';
        queryParams = [isSuspended, req.params.id];
    }

    db.query(updateQuery, queryParams, (err) => {
        if (err) return res.status(500).json({ message: 'Database error' });
        res.status(200).json({ message: 'User status updated' });
    });
});

// ==========================================
// 5. ITEM API ENDPOINTS (NEW)
// ==========================================

// --- NEW: Report a new Lost or Found Item ---
// --- UPDATED: Report Item with Automated Matching ---
app.post('/api/items/report', upload.single('image'), (req, res) => {
    const { userID, itemName, category, description, location, status, latitude, longitude } = req.body;
    const imageURL = req.file ? `/uploads/${req.file.filename}` : null;

    if (!userID || !itemName || !status) {
        return res.status(400).json({ message: 'User ID, Item Name, and Status are required' });
    }

    // 1. Insert the new report into the database
    const insertQuery = `INSERT INTO Item (userID, itemName, category, description, location, status, imageURL, latitude, longitude) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    
    db.query(insertQuery, [userID, itemName, category, description, location, status, imageURL, latitude, longitude], (err, result) => {
        if (err) return res.status(500).json({ message: 'Database error' });

        res.status(201).json({ message: `Successfully reported ${status.toLowerCase()} item!`, itemID: result.insertId });

        // =========================================================
        // 2. SMART AUTOMATED MATCHING ALGORITHM (Location + Keyword)
        // =========================================================
        
        const targetStatus = status === 'Lost' ? 'Found' : 'Lost';

        // --- UPDATED: Added Item.latitude and Item.longitude to the SELECT query ---
        const matchQuery = `
            SELECT Item.itemName, Item.latitude, Item.longitude, User.fcmToken, User.userID 
            FROM Item 
            JOIN User ON Item.userID = User.userID 
            WHERE Item.status = ? AND Item.category = ?
        `;

        db.query(matchQuery, [targetStatus, category], (matchErr, matchResults) => {
            if (matchErr) return console.error("Error in matching algorithm:", matchErr);

            if (matchResults.length > 0) {
                const newWords = itemName.toLowerCase().split(/\s+/);
                
                // Convert the newly uploaded coordinates into numbers
                const newLat = parseFloat(latitude);
                const newLon = parseFloat(longitude);

                matchResults.forEach(match => {
                    if (match.userID.toString() !== userID.toString()) {
                        
                        // --- NEW: THE LOCATION CHECK ---
                        const dbLat = parseFloat(match.latitude);
                        const dbLon = parseFloat(match.longitude);
                        
                        // Calculate the distance using our Haversine function
                        const distanceInKm = getDistanceFromLatLonInKm(newLat, newLon, dbLat, dbLon);
                        
                        // ONLY proceed if the items are within 1.0 km of each other!
                        // (You can change this to 0.5 for 500 meters, or 2.0 for 2km)
                        if (distanceInKm <= 1.0) {
                            
                            const existingWords = match.itemName.toLowerCase().split(/\s+/);
                            const sharedWords = newWords.filter(word => 
                                word.length > 2 && existingWords.includes(word)
                            );

                            if (sharedWords.length > 0) {
                                
                                const title = 'Potential Match Found! 📍🔍';
                                // Note: We even added the distance to the notification body!
                                const body = `A ${status.toLowerCase()} item matching "${sharedWords.join(', ')}" was just reported only ${distanceInKm.toFixed(2)}km away!`;

                                // 1. ALWAYS SAVE TO INBOX 
                                db.query('INSERT INTO Notification (userID, title, body, matchedItemID) VALUES (?, ?, ?, ?)', 
                                [match.userID, title, body, result.insertId], (err) => {
                                    if (err) console.error('Error saving notification to DB:', err);
                                });

                                // 2. ONLY SEND PUSH POP-UP IF THEY HAVE A TOKEN
                                if (match.fcmToken && match.fcmToken.trim() !== "") {
                                    const message = {
                                        notification: { title: title, body: body },
                                        data: {
                                            targetUserID: match.userID.toString(),
                                            matchedItemID: result.insertId.toString() 
                                        },
                                        token: match.fcmToken
                                    };

                                    admin.messaging().send(message)
                                        .then((response) => console.log(`Push sent! Distance: ${distanceInKm.toFixed(2)}km`))
                                        .catch((error) => console.error('Error sending push:', error));
                                } else {
                                    console.log(`User ${match.userID} is offline. Match saved to database inbox only.`);
                                }
                            }
                        } else {
                            console.log(`Match skipped: Items share keywords but are ${distanceInKm.toFixed(2)}km apart.`);
                        }
                    }
                });
            }
        });
    });
});

// --- Fetch all recent items for the HomeScreen ---
app.get('/api/items/recent', (req, res) => {
    // We sort by itemID DESC so the newest items appear at the top
    const query = "SELECT Item.*, User.userName FROM Item JOIN User ON Item.userID = User.userID ORDER BY Item.itemID DESC";
    
    db.query(query, (err, results) => {
        if (err) {
            console.error(err);
            return res.status(500).json({ message: 'Database error fetching items' });
        }
        res.status(200).json(results);
    });
});

// --- NEW: User marks their own item as Resolved ---
app.put('/api/items/:id/resolve', (req, res) => {
    db.query('UPDATE Item SET status = "Resolved" WHERE itemID = ?', [req.params.id], (err) => {
        if (err) return res.status(500).json({ message: 'Database error' });
        res.status(200).json({ message: 'Item marked as resolved!' });
    });
});

// ==========================================
// Delete an Item API Endpoint
// ==========================================
app.delete('/api/items/:id', (req, res) => {
    const itemID = req.params.id;

    const deleteQuery = 'DELETE FROM Item WHERE itemID = ?';
    
    db.query(deleteQuery, [itemID], (err, result) => {
        if (err) {
            console.error(err);
            return res.status(500).json({ message: 'Database error while deleting item' });
        }
        
        // Check if the item actually existed
        if (result.affectedRows === 0) {
            return res.status(404).json({ message: 'Item not found' });
        }
        
        res.status(200).json({ message: 'Item deleted successfully' });
    });
});

// ==========================================
// Update an Item API Endpoint
// ==========================================
// Notice we use 'upload.single("image")' again because they might upload a new photo!
app.put('/api/items/:id', upload.single('image'), (req, res) => {
    const itemID = req.params.id;
    const { itemName, category, description, location, status, latitude, longitude } = req.body;
    
    // Check if the user uploaded a NEW image
    const newImageURL = req.file ? `/uploads/${req.file.filename}` : null;

    let updateQuery;
    let queryParams;

    // If they uploaded a new image, update the imageURL column too
    if (newImageURL) {
        updateQuery = `UPDATE Item SET itemName=?, category=?, description=?, location=?, status=?, latitude=?, longitude=?, imageURL=? WHERE itemID=?`;
        queryParams = [itemName, category, description, location, status, latitude, longitude, newImageURL, itemID];
    } else {
        // If no new image, leave the old imageURL exactly as it is
        updateQuery = `UPDATE Item SET itemName=?, category=?, description=?, location=?, status=?, latitude=?, longitude=? WHERE itemID=?`;
        queryParams = [itemName, category, description, location, status, latitude, longitude, itemID];
    }

    db.query(updateQuery, queryParams, (err, result) => {
        if (err) {
            console.error(err);
            return res.status(500).json({ message: 'Database error while updating item' });
        }
        res.status(200).json({ message: 'Item updated successfully' });
    });
});

// ==========================================
// Update User Profile API Endpoint
// ==========================================
app.put('/api/users/:id', (req, res) => {
    const userID = req.params.id;
    const { userName, userEmail, userPhone } = req.body;

    if (!userName || !userEmail || !userPhone) {
        return res.status(400).json({ message: 'All fields are required' });
    }

    const updateQuery = 'UPDATE User SET userName = ?, userEmail = ?, userPhone = ? WHERE userID = ?';
    
    db.query(updateQuery, [userName, userEmail, userPhone, userID], (err, result) => {
        if (err) {
            console.error(err);
            return res.status(500).json({ message: 'Database error updating profile' });
        }
        res.status(200).json({ message: 'Profile updated successfully' });
    });
});

// ==========================================
// Get User Profile API Endpoint
// ==========================================
app.get('/api/users/:id', (req, res) => {
    const userID = req.params.id;
    
    // We specifically ask for the name, email, and phone matching the ID
    const query = 'SELECT userName, userEmail, userPhone FROM User WHERE userID = ?';
    
    db.query(query, [userID], (err, results) => {
        if (err) {
            console.error(err);
            return res.status(500).json({ message: 'Database error fetching user' });
        }
        if (results.length === 0) {
            return res.status(404).json({ message: 'User not found' });
        }
        // Send back the exact user details
        res.status(200).json(results[0]); 
    });
});

// --- NEW: Save FCM Token ---
app.put('/api/users/:id/token', (req, res) => {
    const { fcmToken } = req.body;
    db.query('UPDATE User SET fcmToken = ? WHERE userID = ?', [fcmToken, req.params.id], (err) => {
        if (err) return res.status(500).json({ message: 'Error saving token' });
        res.status(200).json({ message: 'Token saved' });
    });
});

// --- Get a user's notifications ---
app.get('/api/users/:id/notifications', (req, res) => {
    db.query('SELECT * FROM Notification WHERE userID = ? ORDER BY notifID DESC', [req.params.id], (err, results) => {
        if (err) return res.status(500).json({ message: 'Database error' });
        res.status(200).json(results);
    });
});

// --- Clear FCM Token on Logout ---
app.put('/api/users/:id/clear-token', (req, res) => {
    db.query('UPDATE User SET fcmToken = NULL WHERE userID = ?', [req.params.id], (err) => {
        if (err) return res.status(500).json({ message: 'Error clearing token' });
        res.status(200).json({ message: 'Token cleared' });
    });
});

// --- Mark Notification as Read ---
app.put('/api/notifications/:id/read', (req, res) => {
    db.query('UPDATE Notification SET isRead = TRUE WHERE notifID = ?', [req.params.id], (err) => {
        if (err) return res.status(500).json({ message: 'Error updating notification' });
        res.status(200).json({ message: 'Notification marked as read' });
    });
});

// ==========================================
// HELPER: Haversine Formula for GPS Distance
// ==========================================
function getDistanceFromLatLonInKm(lat1, lon1, lat2, lon2) {
    const R = 6371; // Radius of the Earth in kilometers
    const dLat = (lat2 - lat1) * (Math.PI / 180);
    const dLon = (lon2 - lon1) * (Math.PI / 180);
    const a = 
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) * Math.sin(dLon / 2) * Math.sin(dLon / 2); 
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)); 
    return R * c; // Returns distance in KM
}

// ==========================================
// 7. CHAT API ENDPOINTS
// ==========================================

// --- 1. GET CHAT INBOX (Must be at the top!) ---
app.get('/api/chat/inbox/:userID', (req, res) => {
    // 1. Force the ID to a number
    const userID = parseInt(req.params.userID, 10); 
    
    // 2. Safer SQL Query: Use LEFT JOIN so messages aren't hidden if a user was deleted!
    const query = `
        SELECT 
            m.messageID, m.senderID, m.receiverID, m.messageText, m.createdAt,
            sender.userName AS senderName,
            receiver.userName AS receiverName
        FROM Message m
        LEFT JOIN User sender ON m.senderID = sender.userID
        LEFT JOIN User receiver ON m.receiverID = receiver.userID
        WHERE m.senderID = ? OR m.receiverID = ?
        ORDER BY m.createdAt DESC
    `;
    
    db.query(query, [userID, userID], (err, results) => {
        if (err) {
            console.error("Inbox Database Error:", err);
            return res.status(500).json({ message: 'Database error' });
        }
        
        // --- TERMINAL DEBUGGING ---
        console.log(`\n--- INBOX CHECK FOR USER ${userID} ---`);
        console.log(`The database found ${results.length} raw messages.`);
        
        const uniqueChats = [];
        const seenContacts = new Set();
        
        results.forEach(row => {
            // 3. Let JavaScript figure out who the "other person" is
            const isMeSender = (row.senderID === userID);
            const contactID = isMeSender ? row.receiverID : row.senderID;
            const contactName = isMeSender ? row.receiverName : row.senderName;
            
            const contactStr = contactID.toString();
            
            // Only add the newest message for each contact to the list
            if (!seenContacts.has(contactStr)) {
                seenContacts.add(contactStr);
                uniqueChats.push({
                    messageID: row.messageID,
                    senderID: row.senderID,
                    receiverID: row.receiverID,
                    messageText: row.messageText,
                    createdAt: row.createdAt,
                    contactName: contactName,
                    contactID: contactID
                });
            }
        });
        
        console.log("Sending this final list to Flutter:", uniqueChats);
        res.status(200).json(uniqueChats);
    });
});

// --- 2. Get Chat History between two users ---
app.get('/api/chat/:userA/:userB', (req, res) => {
    const { userA, userB } = req.params;
    
    // Find all messages where A sent to B, OR B sent to A, sorted by oldest to newest
    const query = `
        SELECT * FROM Message 
        WHERE (senderID = ? AND receiverID = ?) OR (senderID = ? AND receiverID = ?)
        ORDER BY createdAt ASC
    `;
    
    db.query(query, [userA, userB, userB, userA], (err, results) => {
        if (err) return res.status(500).json({ message: 'Database error fetching chat' });
        res.status(200).json(results);
    });
});

// --- 3. Send a New Message (UPDATED WITH PUSH NOTIFICATIONS) ---
app.post('/api/chat/send', (req, res) => {
    const { senderID, receiverID, messageText } = req.body;

    if (!senderID || !receiverID || !messageText) {
        return res.status(400).json({ message: 'Missing chat data' });
    }

    const insertQuery = 'INSERT INTO Message (senderID, receiverID, messageText) VALUES (?, ?, ?)';
    db.query(insertQuery, [senderID, receiverID, messageText], (err, result) => {
        if (err) return res.status(500).json({ message: 'Database error saving message' });
        
        res.status(201).json({ message: 'Message sent successfully' });

        // --- NEW: SEND PUSH NOTIFICATION TO RECEIVER ---
        const pushQuery = `
            SELECT u1.fcmToken, u2.userName AS senderName 
            FROM User u1, User u2 
            WHERE u1.userID = ? AND u2.userID = ?
        `;
        db.query(pushQuery, [receiverID, senderID], (pushErr, pushResults) => {
            if (pushErr) return console.error('Error fetching token for chat:', pushErr);
            
            if (pushResults.length > 0) {
                const receiverToken = pushResults[0].fcmToken;
                const senderName = pushResults[0].senderName;

                if (receiverToken && receiverToken.trim() !== "") {
                    const message = {
                        notification: { 
                            title: `New Message from ${senderName}`, 
                            body: messageText 
                        },
                        data: {
                            type: 'chat', // Hidden label so Flutter knows it's a Chat, not a Match!
                            targetUserID: receiverID.toString(),
                            senderID: senderID.toString()
                        },
                        token: receiverToken
                    };

                    admin.messaging().send(message)
                        .then(() => console.log(`Chat notification sent to User ${receiverID}`))
                        .catch((err) => console.error('Failed to send chat notification:', err));
                }
            }
        });
    });
});

// ==========================================
// 6. Start the Server
// ==========================================
// Keep this line!
const PORT = process.env.PORT || 3000;

// Change the code below to this:
app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server is running on http://10.193.146.11:${PORT}`);
    console.log(`Accepting connections from your mobile device...`);
});