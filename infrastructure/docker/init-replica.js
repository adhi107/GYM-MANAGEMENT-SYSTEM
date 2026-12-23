try {
  rs.status();
} catch (error) {
  if (error.code !== 94) throw error;
  rs.initiate({_id:"rs0",members:[{_id:0,host:"mongo:27017"}]});
}
for (let attempt = 0; attempt < 45; attempt++) {
  if (db.hello().isWritablePrimary) quit(0);
  sleep(1000);
}
quit(1);

