import express from "express";

const app=express();
app.use(express.json());

var cache=new Map();
var log=[];  //persistence from json file later
const myId="server3";
var currentTerm=1;
var votedFor=null;
var role="follower";
var leaderAddress=null;
var leaderId=null;
var lastHeartbeat=Date.now();
var electionHappening=false;
const myAddress="http://localhost:3003";
var timeout=150+Math.random()*150;
const servers=["http://localhost:3001","http://localhost:3002"];
var lastApplied=-1;
var commitIndex=-1;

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

async function forwardToLeader(operation,key,value){
    try{
        const result=await fetch(leaderAddress+"/write",{
            method:"POST",
            headers:{
                'Content-Type':'application/json'
            },
            body:JSON.stringify({
                operation:operation,
                key:key,
                value:value
            })
        })
        const success=await result.json();
        return success.success;
    }catch{
        return false;
    }
}

async function handleRequest(operation,key,value){
    log.push({term:currentTerm,operation:operation,key:key,value:value});
    const majority=Math.floor((servers.length+1)/2+1);
    var acks=1;
    for (const server of servers){
        try{
            const response=await fetch(server+"/change",{
                method:"POST",
                headers:{
                    'Content-Type':'application/json'
                },
                body:JSON.stringify({
                    prevLogIndex:log.length-2,
                    prevLogTerm:log.length-2>=0?log[log.length-2].term:0,
                    operation:operation,
                    key:key,
                    value:value,
                    index:log.length-1,
                    term:currentTerm
                })
            })
            const ack=await response.json();
            if (ack.success){
                acks+=1;
            }
        }catch{}
    }
    if (acks>=majority){
        operation=="set"?cache.set(key,value):cache.delete(key);
        commitIndex=log.length-1;
        lastApplied=commitIndex;
        for (const server of servers){
            fetch(server+"/commit",{
                method:"POST",
                headers:{
                    'Content-Type':"application/json"
                },
                body:JSON.stringify({
                    commitIndex:commitIndex,
                    term:currentTerm
                })
            })
            .catch(()=>{})
        }
        return true;
    }else{
        return false;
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

app.post("/write", async (req,res)=>{
    if (role=="leader"){
        const success=await handleRequest(req.body.operation,req.body.key,req.body.value);
        return res.json({success:success});
    }else{
        return res.json({success:false});  //change to a message telling the current leader
    }
})

app.post("/change",async (req,res)=>{
    if (role!=="leader"){
        if (req.body.term<currentTerm){
            //handle being behind
            return res.json({success:false});
        }
        if (req.body.term>currentTerm){
            currentTerm=req.body.term;
            role="follower";
        }
        if(req.body.index>log.length){
            //handle log has less length
            return res.json({success:false});
        }
        if (req.body.prevLogIndex>=0){
            if (log[req.body.prevLogIndex].term!==req.body.prevLogTerm){
                //handle log divergence
                return res.json({success:false});
            }
        }
        log[req.body.index]={term:req.body.term,operation:req.body.operation,key:req.body.key,value:req.body.value};
        return res.json({success:true});
    }
})

app.post("/commit", async (req,res)=>{
    if (req.body.term!==currentTerm){
        //handle being behind
        return res.json({success:false}); //leader doesn't care though
    }
    if (req.body.commitIndex-log.length>=2){
        //handle being behind on the log length
        return res.json({success:false});
    }
    if (req.body.commitIndex-lastApplied>=2){
        //catch up on applying cache
        for (var i=lastApplied+1;i<req.body.commitIndex;i++){
            const entry=log[i];
            entry.operation=="set"?cache.set(entry.key,entry.value):cache.delete(entry.key);

        }
        lastApplied=req.body.commitIndex-1;
    }
    const commit=log[req.body.commitIndex];
    commit.operation=="set"?cache.set(commit.key,commit.value):cache.delete(commit.key);
    commitIndex=req.body.commitIndex;
    lastApplied=commitIndex;
    return res.json({success:true});
})

app.post("/set",async (req,res)=>{
    if (role=="leader"){
        const success=await handleRequest("set",req.body.key,req.body.value);
        res.json({success:success});
    }else{
        const success = await forwardToLeader("set",req.body.key,req.body.value);
        res.json({success:success});
    }
})

app.get("/log",(req,res)=>{
    res.send(JSON.stringify({log:log}));
})

app.delete("/delete/:key",async (req,res)=>{
    if (role=="leader"){
        const success=await handleRequest("delete",req.params.key,null);
    }else{
        const success=await forwardToLeader("delete",req.params.key,null);
        res.json({success:success});
    }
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
        votedFor=candidate;
        currentTerm=voteTerm;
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