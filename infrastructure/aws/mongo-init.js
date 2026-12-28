const database = db.getSiblingDB("formline");
database.createUser({
  user: "formline_app",
  pwd: process.env.MONGO_APP_PASSWORD,
  roles: [{ role: "readWrite", db: "formline" }],
});
