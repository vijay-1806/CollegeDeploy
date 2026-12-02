package college;
import java.util.Map;
import org.springframework.boot.*;
import org.springframework.boot.autoconfigure.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.jdbc.core.JdbcTemplate;
@SpringBootApplication
@RestController
public class Application {
 private final JdbcTemplate db;
 public Application(JdbcTemplate db) { this.db=db; }
 public static void main(String[] args) { SpringApplication.run(Application.class,args); }
 @GetMapping("/") public Map<String,Object> home() {
 return Map.of("application","CollegeDeploy sample","database",db.queryForObject("SELECT 1",Integer.class));
 }
}
