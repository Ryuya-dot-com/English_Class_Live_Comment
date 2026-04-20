// Firebase設定
const firebaseConfig = {
  apiKey: "AIzaSyCzf8xa5gy9avNskVRKOMhmAE8gvfmwtrQ",
  authDomain: "class-live-comment.firebaseapp.com",
  databaseURL: "https://class-live-comment-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "class-live-comment",
  storageBucket: "class-live-comment.firebasestorage.app",
  messagingSenderId: "466078070590",
  appId: "1:466078070590:web:425bd5f9d095bace7cde6f"
};

firebase.initializeApp(firebaseConfig);
const db = firebase.database();
