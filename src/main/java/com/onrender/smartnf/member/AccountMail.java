package com.onrender.smartnf.member;
import jakarta.annotation.PreDestroy;
import java.util.concurrent.*;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Component;
@Component
public class AccountMail {
 private final ExecutorService proofMail=new ThreadPoolExecutor(1,2,15,TimeUnit.SECONDS,
     new ArrayBlockingQueue<>(32),r->{var t=new Thread(r,"smartnf-account-mail");t.setDaemon(true);return t;},
     new ThreadPoolExecutor.AbortPolicy());
 @PreDestroy void stop(){proofMail.shutdownNow();}
 void queueProof(String to,String code,boolean recovery){
  try{proofMail.execute(()->{
   try{
    if(!ready())return;
    var message=new SimpleMailMessage();message.setFrom(from);message.setTo(to);
    String title=recovery?"비밀번호 복구":"로그인 이메일 확인";
    message.setSubject("[SmartNF] "+title);
    message.setText(title+" 코드입니다. 10분 이내에 직접 연 SmartNF 화면에서 사용하세요.\n\n"
        +code+"\n\n요청하지 않았다면 이 메일을 무시하고 코드를 공유하지 마세요.");
    sender.getObject().send(message);
   }catch(RuntimeException ignored){/* SMTP errors and codes are not exposed to the requester. */}
  });}catch(RejectedExecutionException ignored){/* Latest request can be retried after expiry. */}
 }
 private final ObjectProvider<JavaMailSender> sender;private final boolean enabled;private final String from;private final String host;
 public AccountMail(ObjectProvider<JavaMailSender> sender,@Value("${smartnf.account.mail-enabled:false}") boolean enabled,@Value("${smartnf.account.mail-from:}") String from,@Value("${spring.mail.host:}") String host){this.sender=sender;this.enabled=enabled;this.from=from;this.host=host;}
 public boolean ready(){return enabled&&!host.isBlank()&&!from.isBlank()&&!from.contains("\r")&&!from.contains("\n")&&sender.getIfAvailable()!=null;}
 public void send(String to,String code,String kind){
  if(!ready())throw new IllegalStateException("메일 서버 설정이 필요합니다.");
  var mail=new SimpleMailMessage();mail.setFrom(from);mail.setTo(to);mail.setSubject("[SmartNF] 로그인 이메일 변경 확인 ("+kind+")");
  mail.setText("로그인 이메일 변경 요청의 "+kind+" 확인 코드입니다.\n\n"+code+"\n\n10분 이내에 SmartNF 계정 설정 화면에서 두 이메일의 코드를 입력하세요. 요청하지 않았다면 코드를 공유하지 말고 비밀번호를 변경하세요. 새 요청을 보내면 이전 코드는 사용할 수 없습니다.");
  sender.getObject().send(mail);
 }
}
