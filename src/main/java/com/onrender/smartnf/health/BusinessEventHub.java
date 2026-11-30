package com.onrender.smartnf.health;

import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import org.springframework.scheduling.annotation.Scheduled;

/** Coarse org-scoped invalidation only; business records remain behind authenticated APIs. */
@Component
public class BusinessEventHub {
    private record Subscription(long member, SseEmitter emitter) {}
    private final ConcurrentHashMap<String, CopyOnWriteArrayList<Subscription>> subscriptions=new ConcurrentHashMap<>();
    protected SseEmitter createEmitter(){return new SseEmitter(60000L);}
    public synchronized SseEmitter subscribe(long member,String org) {
        if(subscriptions.getOrDefault(org,new CopyOnWriteArrayList<>()).stream().filter(s->s.member()==member).count()>=3)
            throw new HealthException(503,"열린 실시간 화면이 많아 자동 조회로 계속 확인합니다.");
        if(subscriptions.values().stream().mapToInt(java.util.List::size).sum()>=100)
            throw new HealthException(503,"실시간 연결이 많아 자동 조회로 계속 확인합니다.");
        var emitter=createEmitter();var subscription=new Subscription(member,emitter);
        subscriptions.computeIfAbsent(org,key->new CopyOnWriteArrayList<>()).add(subscription);
        Runnable remove=()->remove(org,subscription);
        emitter.onCompletion(remove);emitter.onTimeout(remove);emitter.onError(error->remove.run());
        try{emitter.send(SseEmitter.event().name("ready").data("{\"connected\":true}"));}catch(Exception error){remove.run();}
        return emitter;
    }
    private void remove(String org,Subscription subscription) {
        subscriptions.computeIfPresent(org,(key,list)->{list.remove(subscription);return list.isEmpty()?null:list;});
    }
    public void close(long member,String org) {
        for(var entry:subscriptions.getOrDefault(org,new CopyOnWriteArrayList<>()))if(entry.member()==member){remove(org,entry);entry.emitter().complete();}
    }
    public void publish(String org) {
        for(var entry:subscriptions.getOrDefault(org,new CopyOnWriteArrayList<>())){
            try{entry.emitter().send(SseEmitter.event().name("changed").data("{\"refresh\":true}"));}
            catch(Exception error){remove(org,entry);entry.emitter().complete();}
        }
    }
    @Scheduled(fixedDelay=15000)
    public void heartbeat() {
        subscriptions.forEach((org,list)->{for(var entry:list)try{entry.emitter().send(SseEmitter.event().comment("keepalive"));}catch(Exception error){remove(org,entry);}});
    }
}
