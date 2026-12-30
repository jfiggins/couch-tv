// every team My teams can follow: { "nhl:tb": "Lightning", ... } (letters as ESPN writes them)
window.TEAMS = (function () {
  var raw = {
    mlb: "ari Diamondbacks,ath Athletics,atl Braves,bal Orioles,bos Red Sox,chc Cubs,chw White Sox,cin Reds,cle Guardians,col Rockies,det Tigers,hou Astros,kc Royals,laa Angels,lad Dodgers,mia Marlins,mil Brewers,min Twins,nym Mets,nyy Yankees,phi Phillies,pit Pirates,sd Padres,sea Mariners,sf Giants,stl Cardinals,tb Rays,tex Rangers,tor Blue Jays,wsh Nationals",
    nfl: "ari Cardinals,atl Falcons,bal Ravens,buf Bills,car Panthers,chi Bears,cin Bengals,cle Browns,dal Cowboys,den Broncos,det Lions,gb Packers,hou Texans,ind Colts,jax Jaguars,kc Chiefs,lac Chargers,lar Rams,lv Raiders,mia Dolphins,min Vikings,ne Patriots,no Saints,nyg Giants,nyj Jets,phi Eagles,pit Steelers,sea Seahawks,sf 49ers,tb Buccaneers,ten Titans,wsh Commanders",
    nhl: "ana Ducks,bos Bruins,buf Sabres,car Hurricanes,cbj Blue Jackets,cgy Flames,chi Blackhawks,col Avalanche,dal Stars,det Red Wings,edm Oilers,fla Panthers,la Kings,min Wild,mtl Canadiens,nj Devils,nsh Predators,nyi Islanders,nyr Rangers,ott Senators,phi Flyers,pit Penguins,sea Kraken,sj Sharks,stl Blues,tb Lightning,tor Maple Leafs,utah Mammoth,van Canucks,vgk Golden Knights,wpg Jets,wsh Capitals",
    nba: "atl Hawks,bkn Nets,bos Celtics,cha Hornets,chi Bulls,cle Cavaliers,dal Mavericks,den Nuggets,det Pistons,gs Warriors,hou Rockets,ind Pacers,lac Clippers,lal Lakers,mem Grizzlies,mia Heat,mil Bucks,min Timberwolves,no Pelicans,ny Knicks,okc Thunder,orl Magic,phi 76ers,phx Suns,por Trail Blazers,sa Spurs,sac Kings,tor Raptors,utah Jazz,wsh Wizards"
  }, out = {};
  Object.keys(raw).forEach(function (l) { raw[l].split(",").forEach(function (t) { var i = t.indexOf(" "); out[l + ":" + t.slice(0, i)] = t.slice(i + 1) + " (" + l.toUpperCase() + ")"; }); });
  return out;
})();
