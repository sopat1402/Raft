import express from "express";

const app=express();
app.use(express.json());

var cache=new Map();
var log=[];
const myId="server3";
var currentTerm=1;
var votedFor=null;
var role="follower";
var leaderAddress=null;
var leaderId=null;
var lastHeartbeat=Date.now();
const myAddress="http://localhost:3003";
var timeout=150+Math.random()*150;
var electionHappening=false;
const servers=["http://localhost:3001","http://localhost:3002"];

async function runForElection(){
    votedFor=myId;
    role="candidate";
    currentTerm+=1;
    leaderAddress=null;
    electionHappening=true;
    var votes=1;
    for (const server of servers){
        try{
            const response = await fetch(server+"/requestVote",{
                method:"POST",
                headers:{
                    'Content-Type':'application/json',
                },
                body:JSON.stringify({
                    candidate:myId,
                    voteTerm:currentTerm,
                    lastLogIndex:log.length,
                    lastLogTerm:log.length?log[log.length-1].term:0
                })
            })
            const result=await response.json();
            if (result.vote){
                votes+=1;
            }
        }catch{}
    }
    if (votes>=Math.floor((servers.length+1)/2) + 1){
        leaderAddress=myAddress;
        role="leader";
        leaderId=myId;
        electionHappening=false;
        console.log(`${myId} is the new leader`);
    }else{
        role="follower";
        votes=1;
        leaderAddress=null;
        votedFor=null;
        leaderId=null;
        electionHappening=false;
    }
}

setInterval(async ()=>{
    if (role=="leader"){
        for (const server of servers){
            try{
            await fetch(server+"/heartbeat",{
                method:"POST",
                headers:{
                    'Content-Type':"application/json"
                },
                body:JSON.stringify({
                    message:"Kneel mofo!!",
                    leader:myAddress,
                    id:myId,
                    currentTerm:currentTerm
                })
            })}catch{}
        }
    }
},50)

setInterval(()=>{
    if (role=="leader") return;
    const interval=Date.now()-lastHeartbeat;
    if (interval>=timeout){
        if (electionHappening) return;
        runForElection();
        lastHeartbeat=Date.now();
    }
},60)

app.post("/set",(req,res)=>{
    const key=req.body.key;
    const value=req.body.value;
    cache.set(key,value);
    log.push({key:key,value:value,term:currentTerm,operation:"set"});
    res.send("Added on server 1");
})

app.get("/log",(req,res)=>{
    res.send(JSON.stringify({log:log}));
})

app.delete("/delete/:key",(req,res)=>{
    const key=req.params.key;
    const value=cache.get(key);
    cache.delete(key);
    log.push({key:key,value:value,operation:"delete",term:currentTerm});
})

app.post("/requestVote",(req,res)=>{
    const voteTerm=req.body.voteTerm;
    const candidate=req.body.candidate;
    const lastLogIndex=req.body.lastLogIndex;
    const lastLogTerm=req.body.lastLogTerm;
    if (voteTerm<currentTerm){
        return res.json({vote:false});
    }
    if (voteTerm>currentTerm){
        return res.json({vote:true});
    }
    if (votedFor!==null){
        return res.json({vote:false});
    }
    const myLastLogIndex=log.length;
    const myLastLogTerm=log.length?log[log.length-1].term:0;
    let logIsGood=false;
    if (lastLogTerm>myLastLogTerm){
        logIsGood=true;
    }
    else if (lastLogTerm===myLastLogTerm){
        logIsGood=lastLogIndex>=myLastLogIndex;
    }
    if (!logIsGood){
        return res.json({vote:false});
    }
    currentTerm=voteTerm;
    votedFor=candidate;
    return res.json({vote:true});
})

app.post("/heartbeat",(req,res)=>{
    lastHeartbeat=Date.now();
    res.sendStatus(200);
    leaderAddress=req.body.leader;
    timeout=150+Math.random()*150;
    currentTerm=req.body.currentTerm;
    role="follower";
    if (req.body.id!=leaderId){
        leaderId=req.body.id;
        console.log(`${leaderId} is the new leader`);
    }
})

app.listen(3003,()=>{
    console.log("Server running on port 3003");
})