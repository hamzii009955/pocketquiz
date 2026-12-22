PocketQuiz Server
=================
Run locally:  node server.js   then open http://localhost:3000
Admin panel:  http://localhost:3000/admin

Free hosting (Render):
1. Create account at render.com
2. New > Web Service > upload/connect this folder
3. Build command: (leave empty)
4. Start command: node server.js
5. Environment variable: ADMIN_KEY = your-secret-key
6. Deploy. Your app link will be like https://pocketquiz.onrender.com
7. Admin panel: https://pocketquiz.onrender.com/admin

Important: free hosting may reset data.json when it restarts.
For real users, move data to a free database (MongoDB Atlas / Supabase).
